import { assert, beforeAll, describe, test } from "vitest";
import { g, helpers } from "../../util/index.ts";
import { player, team } from "../index.ts";
import { addContract, createContract } from "../contract/index.ts";
import { getCurrentContract } from "../../../common/contracts.ts";
import { resetCache, resetG } from "../../../test/helpers.ts";
import { DEFAULT_LEVEL } from "../../../common/budgetLevels.ts";
import { PHASE } from "../../../common/constants.ts";
import type { Player } from "../../../common/types.ts";
import {
	decideTradeConsent,
	filterConsenting,
} from "./clauseConsent.hockey.ts";

// Team 0 is the neutral current team, team 1 a contender with a loud fan base, team 2 a bad team nobody cares about
const STRONG = 1;
const WEAK = 2;
const NUM_PLAYERS = 20;

const makeVeteran = (
	clause: "NTC" | "MNTC" | "NMC",
	{ age = 30, pid = 0 }: { age?: number; pid?: number } = {},
) => {
	const p = player.generate(0, age, 2010, true, DEFAULT_LEVEL);
	p.contractDemand!.clause = clause;
	addContract(
		p,
		createContract({ contract: p.contractDemand!, type: "unknown" }),
	);
	return { ...p, pid } as Player;
};

beforeAll(async () => {
	resetG();
	g.setWithoutSavingToDB("phase", PHASE.PLAYOFFS);

	const teamsDefault = helpers.getTeamsDefault().slice(0, 3);
	const teamSeasons = teamsDefault.map((t) => {
		const ts = team.genSeasonRow(t);
		ts.won = 35;
		ts.lost = 35;
		ts.hype = 0.5;
		if (t.tid === STRONG) {
			ts.won = 55;
			ts.lost = 15;
			ts.hype = 1;
		} else if (t.tid === WEAK) {
			ts.won = 15;
			ts.lost = 55;
			ts.hype = 0;
		}
		return ts;
	});

	await resetCache({
		teams: teamsDefault.map(team.generate),
		teamSeasons,
	});
});

const countConsents = async (clause: "NTC" | "NMC", toTid: number) => {
	let count = 0;
	for (let pid = 0; pid < NUM_PLAYERS; pid++) {
		const p = makeVeteran(clause, { pid });
		if ((await decideTradeConsent(p, toTid)).ok) {
			count += 1;
		}
	}
	return count;
};

describe("decideTradeConsent", () => {
	test("a M-NTC player refuses listed teams and accepts the others", async () => {
		const p = makeVeteran("MNTC");
		getCurrentContract(p)!.noTradeTids = [WEAK];

		const refusal = await decideTradeConsent(p, WEAK);
		assert.strictEqual(refusal.ok, false);
		assert.include((refusal as any).msg, "modified no-trade clause");
		assert.strictEqual((await decideTradeConsent(p, STRONG)).ok, true);
	});

	test("a dormant clause never blocks", async () => {
		const p = makeVeteran("NMC", { age: 23 });
		assert.strictEqual((await decideTradeConsent(p, WEAK)).ok, true);
	});

	test("nothing is blocked when the flag is off", async () => {
		g.setWithoutSavingToDB("contractClauses", false);
		const p = makeVeteran("MNTC");
		getCurrentContract(p)!.noTradeTids = [WEAK];
		assert.strictEqual((await decideTradeConsent(p, WEAK)).ok, true);
		g.setWithoutSavingToDB("contractClauses", true);
	});

	test("the decision is deterministic", async () => {
		const p = makeVeteran("NTC", { pid: 5 });
		const first = await decideTradeConsent(p, STRONG);
		const second = await decideTradeConsent(p, STRONG);
		assert.deepEqual(first, second);
	});

	test("NTC and NMC players mostly accept an attractive destination and refuse an unattractive one", async () => {
		for (const clause of ["NTC", "NMC"] as const) {
			assert.isAtLeast(await countConsents(clause, STRONG), 12);
			assert.isAtMost(await countConsents(clause, WEAK), 5);
		}
	});
});

test("filterConsenting drops the players who refuse", async () => {
	const listed = makeVeteran("MNTC", { pid: 100 });
	getCurrentContract(listed)!.noTradeTids = [WEAK];
	const free = makeVeteran("MNTC", { pid: 101 });
	getCurrentContract(free)!.noTradeTids = [];

	const kept = await filterConsenting([listed, free], WEAK);
	assert.deepEqual(
		kept.map((p) => p.pid),
		[101],
	);
});
