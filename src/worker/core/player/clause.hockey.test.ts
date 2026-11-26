import { assert, beforeEach, describe, test } from "vitest";
import { g, helpers } from "../../util/index.ts";
import { team } from "../index.ts";
import { resetCache, resetG } from "../../../test/helpers.ts";
import { PHASE } from "../../../common/constants.ts";
import {
	genClauseDemand,
	genNoTradeTids,
	isClauseActive,
	waivePremiumAmount,
} from "./clause.hockey.ts";

const SEASON = 2025;

// Values 0-99, so a player's valueNoPot is also his percentile
const POOL = Array.from({ length: 100 }, (_, i) => i);

const makePlayer = ({
	age = 28,
	gpBySeason = [],
	valueNoPot = 50,
	exp = SEASON + 3,
	clause,
	draftYear = 2000,
}: {
	age?: number;
	gpBySeason?: number[];
	valueNoPot?: number;
	exp?: number;
	clause?: "NTC" | "MNTC" | "NMC";
	draftYear?: number;
}) =>
	({
		born: { year: SEASON - age },
		ratings: [{ pos: "C" }],
		stats: gpBySeason.map((gp, i) => ({
			season: SEASON - gpBySeason.length + i,
			gp,
			playoffs: false,
		})),
		tid: 0,
		contracts: [
			{
				type: "freeAgent",
				start: SEASON,
				amounts: Array(Math.max(1, exp - SEASON + 1)).fill(4000),
				payments: [],
				clause,
			},
		],
		exp,
		value: valueNoPot,
		valueNoPot,
		draft: { year: draftYear },
	}) as any;

beforeEach(() => {
	resetG();
	g.setWithoutSavingToDB("season", SEASON);
	g.setWithoutSavingToDB("phase", PHASE.REGULAR_SEASON);
});

describe("isClauseActive", () => {
	test("activates at age 27", () => {
		assert.strictEqual(
			isClauseActive(makePlayer({ age: 27, clause: "NTC" })),
			true,
		);
		assert.strictEqual(
			isClauseActive(makePlayer({ age: 26, clause: "NTC" })),
			false,
		);
	});

	test("activates at 7 accrued seasons before 27, and is dormant before that", () => {
		const veteran = makePlayer({
			age: 24,
			gpBySeason: [82, 82, 82, 82, 82, 82, 82],
			clause: "NMC",
		});
		assert.strictEqual(isClauseActive(veteran), true);

		const young = makePlayer({
			age: 24,
			gpBySeason: [82, 82, 82],
			clause: "NMC",
		});
		assert.strictEqual(isClauseActive(young), false);
	});

	test("no clause or flag off means inactive", () => {
		assert.strictEqual(isClauseActive(makePlayer({ age: 30 })), false);

		g.setWithoutSavingToDB("contractClauses", false);
		assert.strictEqual(
			isClauseActive(makePlayer({ age: 30, clause: "NMC" })),
			false,
		);
	});
});

describe("genClauseDemand", () => {
	const demand = (p: any) => genClauseDemand(p, { exp: p.exp }, POOL);

	test("tiers follow the value percentile", () => {
		assert.strictEqual(demand(makePlayer({ valueNoPot: 95 })), "NMC");
		assert.strictEqual(demand(makePlayer({ valueNoPot: 80 })), "NTC");
		assert.strictEqual(demand(makePlayer({ valueNoPot: 65 })), "MNTC");
		assert.strictEqual(demand(makePlayer({ valueNoPot: 40 })), undefined);
	});

	test("one-year contracts and rookie contracts get no clause", () => {
		assert.strictEqual(
			demand(makePlayer({ valueNoPot: 95, exp: SEASON })),
			undefined,
		);
		assert.strictEqual(
			genClauseDemand(
				makePlayer({ valueNoPot: 95 }),
				{ exp: SEASON + 3, rookie: true },
				POOL,
			),
			undefined,
		);
	});

	test("a young player only gets a clause if it would activate during the contract", () => {
		assert.strictEqual(
			demand(makePlayer({ age: 22, valueNoPot: 95, exp: SEASON + 2 })),
			undefined,
		);
		assert.strictEqual(
			demand(makePlayer({ age: 22, valueNoPot: 95, exp: SEASON + 5 })),
			"NMC",
		);
	});

	test("young non-star gets nothing", () => {
		assert.strictEqual(
			demand(makePlayer({ age: 22, valueNoPot: 40 })),
			undefined,
		);
	});
});

test("waivePremiumAmount adds the type premium, tuned by mood traits", () => {
	assert.strictEqual(
		waivePremiumAmount(5000, "NMC", []),
		helpers.roundContract(5500),
	);
	assert.strictEqual(
		waivePremiumAmount(5000, "NTC", []),
		helpers.roundContract(5350),
	);

	g.setWithoutSavingToDB("playerMoodTraits", true);
	assert.strictEqual(
		waivePremiumAmount(5000, "NMC", ["$"]),
		helpers.roundContract(5375),
	);
	assert.strictEqual(
		waivePremiumAmount(5000, "NMC", ["L"]),
		helpers.roundContract(5750),
	);
});

test("genNoTradeTids lists a third of the other teams, excluding his own, deterministically", async () => {
	const teamsDefault = helpers.getTeamsDefault().slice(0, 6);
	await resetCache({
		teams: teamsDefault.map(team.generate),
	});

	const tids = await genNoTradeTids({ pid: 7 }, 2);
	assert.strictEqual(tids.length, 2);
	assert.notInclude(tids, 2);
	assert.deepEqual(await genNoTradeTids({ pid: 7 }, 2), tids);
});
