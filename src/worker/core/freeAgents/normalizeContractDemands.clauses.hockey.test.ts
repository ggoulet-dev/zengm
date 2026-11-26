import { assert, beforeEach, test } from "vitest";
import { player, team } from "../index.ts";
import { idb } from "../../db/index.ts";
import { g, helpers } from "../../util/index.ts";
import { resetCache, resetG } from "../../../test/helpers.ts";
import { DEFAULT_LEVEL } from "../../../common/budgetLevels.ts";
import { CLAUSE_TIER_PCT } from "../../../common/constants.hockey.ts";
import { normalizeContractDemands } from "./normalizeContractDemands.ts";

const SEASON = 2025;
const NUM_TEAMS = 12;

beforeEach(() => {
	resetG();
	g.setWithoutSavingToDB("season", SEASON);
});

test("new league contract demands carry a clause by value percentile, only on contracts of 2+ years", async () => {
	const teamsDefault = helpers.getTeamsDefault().slice(0, NUM_TEAMS);
	const players: any[] = [];
	for (let tid = 0; tid < NUM_TEAMS; tid++) {
		for (let i = 0; i < 15; i++) {
			const age = 22 + ((tid * 15 + i) % 11);
			const p = player.generate(
				tid,
				age,
				SEASON - (age - 18),
				true,
				DEFAULT_LEVEL,
			);
			await player.develop(p, age - 18, false, DEFAULT_LEVEL);
			players.push(p);
		}
	}

	await resetCache({
		players,
		teams: teamsDefault.map(team.generate),
		teamSeasons: teamsDefault.map((t) => team.genSeasonRow(t)),
		teamStats: teamsDefault.map((t) => team.genStatsRow(t.tid)),
	});
	for (const p of await idb.cache.players.getAll()) {
		await player.updateValues(p);
		await idb.cache.players.put(p);
	}

	await normalizeContractDemands({ type: "newLeague" });

	const after = await idb.cache.players.getAll();
	const values = after.map((p) => p.valueNoPot);
	const percentile = (value: number) =>
		values.filter((v) => v < value).length / values.length;

	const withClause = after.filter((p) => p.contractDemand?.clause);
	assert.isAbove(withClause.length, 0);

	for (const p of withClause) {
		// Phase is before the playoffs, so the current season counts
		assert.isAtLeast(p.contractDemand!.exp - SEASON + 1, 2);
		assert.isAtLeast(
			percentile(p.valueNoPot),
			CLAUSE_TIER_PCT[p.contractDemand!.clause!],
		);
	}

	// Stars outrank regulars when it comes to the clause they ask for
	const average = (clause: "NMC" | "MNTC") => {
		const ps = withClause.filter((p) => p.contractDemand!.clause === clause);
		return ps.reduce((sum, p) => sum + p.valueNoPot, 0) / ps.length;
	};
	assert.isAbove(average("NMC"), average("MNTC"));
});
