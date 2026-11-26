import { assert, beforeEach, test } from "vitest";
import { g } from "../../util/index.ts";
import { player } from "../index.ts";
import { resetCache, resetG } from "../../../test/helpers.ts";
import { DEFAULT_LEVEL } from "../../../common/budgetLevels.ts";
import { PHASE } from "../../../common/constants.ts";
import autoProtect from "./autoProtect.ts";

// valueFuzz by pid; pid 4 is the weakest but holds a no-movement clause
const VALUES = [80, 70, 60, 50, 20];

beforeEach(async () => {
	resetG();
	g.setWithoutSavingToDB("phase", PHASE.EXPANSION_DRAFT);
	g.setWithoutSavingToDB("expansionDraft", {
		phase: "protection",
		numPerTeam: 1,
		numProtectedPlayers: 2,
		expansionTids: [1],
		protectedPids: {},
		allowSwitchTeam: false,
	});

	const players = VALUES.map((value) => {
		const p = player.generate(0, 25, 2017, true, DEFAULT_LEVEL);
		p.valueFuzz = value;
		p.born.year = g.get("season") - 30;
		return p;
	});
	players[4]!.contractDemand!.clause = "NMC";

	await resetCache({ players });
});

test("a player with a no-movement clause is protected ahead of better players", async () => {
	const pids = await autoProtect(0);

	assert.sameMembers(pids, [4, 0]);
});

test("without clauses the best players are protected", async () => {
	g.setWithoutSavingToDB("contractClauses", false);

	assert.sameMembers(await autoProtect(0), [0, 1]);
});
