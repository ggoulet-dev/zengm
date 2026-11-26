import { assert, beforeAll, test } from "vitest";
import { TRADE_FIT_DV_MAX } from "../../../common/constants.hockey.ts";
import { PLAYER } from "../../../common/constants.ts";
import { DEFAULT_LEVEL } from "../../../common/budgetLevels.ts";
import { idb } from "../../db/index.ts";
import { g, helpers } from "../../util/index.ts";
import { player, team } from "../index.ts";
import { resetCache, resetG } from "../../../test/helpers.ts";
import { ValueChangeCalculator } from "./ValueChangeCalculator.ts";
import { getTradeFit, getTradeFitDv, type Lineup } from "./teamNeeds.hockey.ts";

const LAYOUT = [
	...Array.from({ length: 4 }, () => "C"),
	...Array.from({ length: 8 }, () => "W"),
	...Array.from({ length: 6 }, () => "D"),
	...Array.from({ length: 2 }, () => "G"),
];

// Slots are in LAYOUT order: C1..C4, W1..W8, D1..D6, G1..G2
const SLOT = { C2: 1, G1: 18, G2: 19 };

const genPlayer = (tid: number, age: number, pos: string, ovr: number) => {
	const p = player.generate(tid, age, 2010, true, DEFAULT_LEVEL);
	const ratings = p.ratings[0]!;
	ratings.pos = pos;
	ratings.ovr = ovr;
	ratings.pot = ovr;
	(ratings as any).ovrs = { C: ovr, W: ovr, D: ovr, G: ovr };
	(ratings as any).pots = { C: ovr, W: ovr, D: ovr, G: ovr };
	p.value = ovr;
	p.valueNoPot = ovr;
	p.valueFuzz = ovr;
	p.valueNoPotFuzz = ovr;
	p.contractDemand!.amount = g.get("minContract");

	// Expiring contracts have contractValue 0, which keeps the dv comparisons about the fit term only
	p.contractDemand!.exp = g.get("season");

	return p;
};

const genRoster = (
	tid: number,
	age: number,
	ovr: number,
	overrides: Record<number, number> = {},
) => LAYOUT.map((pos, i) => genPlayer(tid, age, pos, overrides[i] ?? ovr));

// 8 teams, pid = tid * 20 + slot. Everyone is 27, so teams of the same tier share a contention phase and differ only by their lineup.
// - 0-2: weak
// - 3: mid, full lineup. 4: mid, 60 G1 with a 30 backup
// - 5: strong, G1 hole. 6: strong, full lineup. 7: strong, hole from C2 down
const pidOf = (tid: number, slot: number) => tid * LAYOUT.length + slot;

beforeAll(async () => {
	resetG();
	g.setWithoutSavingToDB("numTeams", 8);
	g.setWithoutSavingToDB("numActiveTeams", 8);
	g.setWithoutSavingToDB("farmSystem", true);

	const teamsDefault = helpers.getTeamsDefault().slice(0, 8);

	await resetCache({
		players: [
			...genRoster(0, 27, 35),
			...genRoster(1, 27, 35),
			...genRoster(2, 27, 35),
			...genRoster(3, 27, 60),
			...genRoster(4, 27, 60, { [SLOT.G2]: 30 }),
			...genRoster(5, 27, 75, { [SLOT.G1]: 40, [SLOT.G2]: 40 }),
			...genRoster(6, 27, 75),
			...genRoster(7, 27, 75, {
				[SLOT.C2]: 45,
				[SLOT.C2 + 1]: 45,
				[SLOT.C2 + 2]: 45,
			}),

			// Free agent goalie better than every mid-table starter
			genPlayer(PLAYER.FREE_AGENT, 27, "G", 70),

			// Farm goalies, one incoming (free agent) and one outgoing (team 6)
			{ ...genPlayer(PLAYER.FREE_AGENT, 27, "G", 70), farm: true },
			{ ...genPlayer(6, 27, "G", 40), farm: true },
		],
		teams: teamsDefault.map((t) => team.generate(t)),
	});
});

const NO_TRADE = {
	pidsAdd: [] as number[],
	pidsRemove: [] as number[],
	dpidsAdd: [],
	dpidsRemove: [],
	tradingPartnerTid: undefined,
};

const PID_FA = pidOf(8, 0);
const PID_FA_FARM = pidOf(8, 1);
const PID_FARM_OUT = pidOf(8, 2);

test("getTeamNeeds finds a weak G1 and a C2 hole", async () => {
	const calculator = new ValueChangeCalculator();
	const g1Needs = await calculator.getTeamNeeds(5);
	assert.strictEqual(g1Needs[0]?.slot, "G1");

	const slots = (await calculator.getTeamNeeds(7)).map((need) => need.slot);
	assert.include(slots, "C2");
	assert.notInclude(slots, "C1");
});

test("getTeamNeeds returns nothing for a complete team", async () => {
	assert.deepEqual(await new ValueChangeCalculator().getTeamNeeds(3), []);
});

test("a goalie is worth more to the team with the G1 hole than to a full team", async () => {
	const calculator = new ValueChangeCalculator();
	const trade = { ...NO_TRADE, pidsAdd: [PID_FA], tradeFit: true };

	assert.strictEqual(
		await calculator.getContentionPhase(5),
		await calculator.getContentionPhase(6),
	);

	const dvHole = await calculator.evaluate({ tid: 5, ...trade });
	const dvFull = await calculator.evaluate({ tid: 6, ...trade });
	assert.isAbove(dvHole, dvFull);
});

test("giving up a starter that leaves a hole costs more than giving up a spare", async () => {
	const calculator = new ValueChangeCalculator();
	const trade = { ...NO_TRADE, tradeFit: true };

	// Same 60 G1 leaves, team 3 has a 60 backup and team 4 a 30 one
	assert.strictEqual(
		await calculator.getContentionPhase(3),
		await calculator.getContentionPhase(4),
	);

	const dvFull = await calculator.evaluate({
		tid: 3,
		...trade,
		pidsRemove: [pidOf(3, SLOT.G1)],
	});
	const dvHole = await calculator.evaluate({
		tid: 4,
		...trade,
		pidsRemove: [pidOf(4, SLOT.G1)],
	});
	assert.isBelow(dvHole, dvFull);
});

test("the fit is off unless a trade path asks for it", async () => {
	const calculator = new ValueChangeCalculator();
	const trade = { ...NO_TRADE, pidsAdd: [PID_FA] };

	const dvDefault = await calculator.evaluate({ tid: 5, ...trade });
	const dvOff = await calculator.evaluate({
		tid: 5,
		...trade,
		tradeFit: false,
	});
	const dvOn = await calculator.evaluate({ tid: 5, ...trade, tradeFit: true });
	assert.strictEqual(dvDefault, dvOff);
	assert.isAbove(dvOn, dvOff);
});

test("the fit term is clamped in dv", async () => {
	const calculator = new ValueChangeCalculator();
	const pidsRemove = LAYOUT.map((_, slot) => pidOf(6, slot));
	const trade = { ...NO_TRADE, pidsRemove };

	const dvOff = await calculator.evaluate({ tid: 6, ...trade });
	const dvOn = await calculator.evaluate({ tid: 6, ...trade, tradeFit: true });
	assert.closeTo(dvOn - dvOff, -TRADE_FIT_DV_MAX, 1e-9);
});

test("farm players don't count in the fit, incoming or outgoing", async () => {
	const calculator = new ValueChangeCalculator();

	for (const trade of [
		{ tid: 5, pidsAdd: [PID_FA_FARM], pidsRemove: [] },
		{ tid: 6, pidsAdd: [], pidsRemove: [PID_FARM_OUT] },
	]) {
		const base = { ...NO_TRADE, ...trade };
		assert.strictEqual(
			await calculator.evaluate({ ...base, tradeFit: true }),
			await calculator.evaluate({ ...base, tradeFit: false }),
		);
	}
});

test("the phase weight scales the fit", () => {
	assert.isAbove(getTradeFitDv(10, "winNow"), getTradeFitDv(10, "teardown"));
	assert.isAbove(getTradeFitDv(10, "teardown"), 0);
	assert.isBelow(getTradeFitDv(-10, "winNow"), getTradeFitDv(-10, "teardown"));
});

const MEDIAN: Lineup = {
	C: [70, 66, 60, 55, 50, 45, 40],
	W: [72, 70, 68, 66, 64, 60, 55, 50, 45, 40, 35],
	D: [70, 66, 62, 58, 54, 50, 45, 40, 35],
	G: [65, 50, 40, 30, 20],
};

test("a median team gets no fit from any trade shape", () => {
	const shapes = [
		{ out: [{ pos: "G", ovr: 65 }], incoming: [] },
		{
			out: [
				{ pos: "W", ovr: 66 },
				{ pos: "D", ovr: 62 },
			],
			incoming: [{ pos: "W", ovr: 70 }],
		},
		{ out: [{ pos: "C", ovr: 66 }], incoming: [{ pos: "W", ovr: 66 }] },
		{ out: [{ pos: "D", ovr: 58 }], incoming: [{ pos: "D", ovr: 62 }] },
		{ out: [], incoming: [{ pos: "G", ovr: 80 }] },
	] as const;

	for (const { out, incoming } of shapes) {
		assert.closeTo(
			getTradeFit(MEDIAN, MEDIAN, [...out], [...incoming]),
			0,
			1e-9,
		);
	}
});

test("an empty rank is filled at replacement level, not zero", () => {
	// Single goalie: adding a bad backup must not look like a big gain
	const oneGoalie: Lineup = { ...MEDIAN, G: [65] };
	const fit = getTradeFit(oneGoalie, MEDIAN, [], [{ pos: "G", ovr: 40 }]);
	assert.isAtMost(fit, 0);
});

test("lineups of untouched teams survive a partial cache update", async () => {
	const calculator = new ValueChangeCalculator();
	await calculator.evaluate({ tid: 3, ...NO_TRADE });
	const before = (calculator as any).cache.lineups;
	assert.deepEqual(await calculator.getTeamNeeds(3), []);

	// Team 3 loses its starting goalies
	const goalies = [pidOf(3, SLOT.G1), pidOf(3, SLOT.G2)];
	const originals = [];
	for (const pid of goalies) {
		const p = (await idb.cache.players.get(pid))!;
		const ratings = p.ratings.at(-1)!;
		originals.push({ p, ovr: ratings.ovr });
		ratings.ovr = 20;
		(ratings as any).ovrs = { C: 20, W: 20, D: 20, G: 20 };
	}
	calculator.invalidateCache({ teams: [3] });

	const needs = await calculator.getTeamNeeds(3);
	assert.strictEqual(needs[0]?.slot, "G1");
	const after = (calculator as any).cache.lineups;
	assert.notStrictEqual(after[3], before[3]);
	assert.strictEqual(after[4], before[4]);

	for (const { p, ovr } of originals) {
		const ratings = p.ratings.at(-1)!;
		ratings.ovr = ovr;
		(ratings as any).ovrs = { C: ovr, W: ovr, D: ovr, G: ovr };
	}
});
