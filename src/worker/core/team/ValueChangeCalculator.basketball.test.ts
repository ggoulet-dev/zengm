import { assert, test } from "vitest";
import { g, helpers } from "../../util/index.ts";
import { player, team } from "../index.ts";
import { resetCache, resetG } from "../../../test/helpers.ts";
import { DEFAULT_LEVEL } from "../../../common/budgetLevels.ts";
import { ValueChangeCalculator } from "./ValueChangeCalculator.ts";

test("hockey lineup fit is not computed outside hockey", async () => {
	resetG();
	g.setWithoutSavingToDB("numTeams", 3);
	g.setWithoutSavingToDB("numActiveTeams", 3);

	await resetCache({
		players: [0, 1, 2].flatMap((tid) =>
			Array.from({ length: 3 }, () =>
				player.generate(tid, 25, 2010, true, DEFAULT_LEVEL),
			),
		),
		teams: helpers.getTeamsDefault().slice(0, 3).map(team.generate),
	});

	const calculator = new ValueChangeCalculator();
	await calculator.evaluate({
		tid: 0,
		pidsAdd: [3],
		pidsRemove: [0],
		dpidsAdd: [],
		dpidsRemove: [],
		tradingPartnerTid: undefined,
	});

	const cache = (calculator as any).cache;
	assert.isUndefined(cache.lineups);
	assert.isUndefined(cache.medianLineup);
	assert.isUndefined(await calculator.getContentionPhase(0));
});
