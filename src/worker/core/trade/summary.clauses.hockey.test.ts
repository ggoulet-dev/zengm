import { assert, beforeAll, test } from "vitest";
import { g } from "../../util/index.ts";
import { idb } from "../../db/index.ts";
import { getCurrentContract } from "../../../common/contracts.ts";
import { player } from "../index.ts";
import { resetCache, resetG } from "../../../test/helpers.ts";
import { DEFAULT_LEVEL } from "../../../common/budgetLevels.ts";
import summary from "./summary.ts";
import type { TradeTeams } from "../../../common/types.ts";

// Legal position minimums for the trade check, see summary.hockey.test.ts
const POSITIONS_FULL = ["C", "C", "W", "W", "W", "W", "D", "D", "D", "G", "G"];

const genPlayers = (tid: number, positions: string[]) =>
	positions.map((pos) => {
		const p = player.generate(tid, 25, 2017, true, DEFAULT_LEVEL);

		// Old enough for a clause to be in force
		p.born.year = g.get("season") - 30;
		p.ratings[0]!.pos = pos;
		p.contractDemand!.amount = g.get("minContract");
		return p;
	});

const makeTradeTeams = (
	[tid0, pids0]: [number, number[]],
	[tid1, pids1]: [number, number[]],
): TradeTeams => [
	{ tid: tid0, pids: pids0, pidsExcluded: [], dpids: [], dpidsExcluded: [] },
	{ tid: tid1, pids: pids1, pidsExcluded: [], dpids: [], dpidsExcluded: [] },
];

// pids are assigned sequentially from 0 in cache-add order
const PIDS = {
	team0: { listed: 2, other: 3 },
	team1: { w: 13 },
};

beforeAll(async () => {
	resetG();

	const team0 = genPlayers(0, POSITIONS_FULL);
	team0[PIDS.team0.listed]!.contractDemand!.clause = "MNTC";

	await resetCache({
		players: [...team0, ...genPlayers(1, POSITIONS_FULL)],
	});

	const listed = await idb.cache.players.get(PIDS.team0.listed);
	getCurrentContract(listed!)!.noTradeTids = [1];
});

test("a trade sending a M-NTC player to a listed team gets a warning", async () => {
	const s = await summary(
		makeTradeTeams([0, [PIDS.team0.listed]], [1, [PIDS.team1.w]]),
	);

	assert.include(s.warning, "modified no-trade clause");
});

test("the same trade without the clause player has no warning", async () => {
	const s = await summary(
		makeTradeTeams([0, [PIDS.team0.other]], [1, [PIDS.team1.w]]),
	);

	assert.isNull(s.warning);
});
