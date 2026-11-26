import { assert, beforeAll, test } from "vitest";
import { g, helpers } from "../../util/index.ts";
import { player, team } from "../index.ts";
import { resetCache, resetG } from "../../../test/helpers.ts";
import { DEFAULT_LEVEL } from "../../../common/budgetLevels.ts";
import { PHASE, PLAYER } from "../../../common/constants.ts";
import { CLAUSE_WAIVE_PREMIUM } from "../../../common/constants.hockey.ts";
import accept from "./accept.ts";
import { contractYears, waivePremiumAmount } from "../player/clause.hockey.ts";
import { idb } from "../../db/index.ts";
import { generateContractOptions } from "./generateContractOptions.ts";

const SEASON = 2025;
const NEGOTIATION = { pid: 0, tid: 0, resigning: false };
const CLAUSE_INFO = { clause: "NTC" as const, moodTraits: [], name: "Joe" };

beforeAll(async () => {
	resetG();
	g.setWithoutSavingToDB("season", SEASON);
	g.setWithoutSavingToDB("phase", PHASE.REGULAR_SEASON);

	const p = player.generate(PLAYER.FREE_AGENT, 29, 2010, true, DEFAULT_LEVEL);
	p.contractDemand!.clause = "NTC";

	const teamsDefault = helpers.getTeamsDefault().slice(0, 3);
	await resetCache({
		players: [p],
		teams: teamsDefault.map(team.generate),
		teamSeasons: teamsDefault.map((t) => team.genSeasonRow(t)),
	});
});

test("options of 2+ years carry the clause and its salary-premium alternative", async () => {
	const amount = 2;
	const options = await generateContractOptions(
		NEGOTIATION,
		{ amount, exp: SEASON + 2 },
		60,
		CLAUSE_INFO,
	);

	const oneYear = options.find((o) => o.years === 1)!;
	assert.isUndefined(oneYear.clause);
	assert.isUndefined(oneYear.amountNoClause);

	const longer = options.filter((o) => o.years >= 2);
	assert.isAbove(longer.length, 0);
	for (const o of longer) {
		assert.strictEqual(o.clause, "NTC");
		assert.strictEqual(
			o.amountNoClause,
			helpers.roundContract(o.amount * 1000 * (1 + CLAUSE_WAIVE_PREMIUM.NTC)) /
				1000,
		);
	}
});

test("dropping the clause is unavailable when the premium would exceed the max contract", async () => {
	const maxContract = g.get("maxContract");
	const options = await generateContractOptions(
		NEGOTIATION,
		{ amount: maxContract / 1000, exp: SEASON + 2 },
		60,
		CLAUSE_INFO,
	);

	const option = options.find((o) => o.years === 3)!;
	assert.include(option.disabledReasonNoClause, "won't sign");
});

test("accept refuses a clause the player did not ask for", async () => {
	const result = await accept({
		negotiation: NEGOTIATION,
		amount: 2000,
		exp: SEASON + 2,
		clause: "NMC",
		dryRun: true,
	});

	assert.strictEqual(result, "Invalid contract clause.");
});

test("accept refuses to sign without the clause at the base salary, and takes the premium", async () => {
	const p = (await idb.cache.players.getAll())[0]!;
	const mood = await player.moodInfo(p, g.get("userTid"));
	assert.isTrue(mood.willing);

	const withoutClause = (amount: number) =>
		accept({
			negotiation: NEGOTIATION,
			amount,
			exp: SEASON + 2,
			dryRun: true,
		});

	const refusal = await withoutClause(mood.contractAmount);
	assert.include(refusal, "won't sign without his clause");

	const premium = waivePremiumAmount(mood.contractAmount, "NTC", p.moodTraits);
	assert.isUndefined(await withoutClause(premium));
});

test("contract years follow the same start rule as setContract", () => {
	g.setWithoutSavingToDB("phase", PHASE.REGULAR_SEASON);
	assert.strictEqual(contractYears(SEASON + 2), 3);

	// After the deadline a new contract starts next season
	g.setWithoutSavingToDB("phase", PHASE.PLAYOFFS);
	assert.strictEqual(contractYears(SEASON + 2), 2);
	g.setWithoutSavingToDB("phase", PHASE.REGULAR_SEASON);
});
