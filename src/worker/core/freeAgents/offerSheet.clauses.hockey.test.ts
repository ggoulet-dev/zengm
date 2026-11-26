import { assert, beforeAll, test, vi } from "vitest";
import { PHASE, PLAYER } from "../../../common/constants.ts";
import { DEFAULT_LEVEL } from "../../../common/budgetLevels.ts";
import { g, helpers } from "../../util/index.ts";
import { idb } from "../../db/index.ts";
import { resetCache, resetG } from "../../../test/helpers.ts";
import { player, team } from "../index.ts";
import { ValueChangeCalculator } from "../team/ValueChangeCalculator.ts";
import { resolveOfferSheet } from "./offerSheet.hockey.ts";

const SEASON = 2025;

beforeAll(async () => {
	resetG();
	// The compensation tiers and the hard cap check below assume this cap
	g.setWithoutSavingToDB("salaryCap", 80000);
	g.setWithoutSavingToDB("season", SEASON);
	g.setWithoutSavingToDB("phase", PHASE.FREE_AGENCY);
	g.setWithoutSavingToDB("userTid", 5);
	g.setWithoutSavingToDB("userTids", [5]);

	const teamsDefault = helpers.getTeamsDefault().slice(0, 2);
	g.setWithoutSavingToDB(
		"teamInfoCache",
		teamsDefault.map((t) => ({
			abbrev: t.abbrev,
			region: t.region,
			name: t.name,
			imgURL: undefined,
			imgURLSmall: undefined,
			disabled: false,
		})),
	);

	const rfa = player.generate(
		PLAYER.FREE_AGENT,
		22,
		SEASON - 4,
		true,
		DEFAULT_LEVEL,
	);
	await player.develop(rfa, 6, false, DEFAULT_LEVEL);
	rfa.born.year = SEASON - 22;
	rfa.rfaTid = 0;
	rfa.contractDemand = { amount: 4000, exp: SEASON, clause: "NMC" };

	await resetCache({
		players: [rfa],
		teams: teamsDefault.map(team.generate),
		draftPicks: [
			{
				dpid: 1,
				tid: 1,
				originalTid: 1,
				round: 1,
				pick: 0,
				season: SEASON + 1,
			},
			{
				dpid: 2,
				tid: 1,
				originalTid: 1,
				round: 3,
				pick: 0,
				season: SEASON + 1,
			},
		],
	});
});

test("the AI rights team values the offer sheet terms, not the clause he asked for", async () => {
	const spy = vi.spyOn(ValueChangeCalculator.prototype, "evaluate");

	const p = (
		await idb.cache.players.indexGetAll("playersByTid", PLAYER.FREE_AGENT)
	).find((p2) => p2.rfaTid === 0);
	assert(p);

	await resolveOfferSheet({
		p: p as any,
		offerTid: 1,
		contract: { amount: 5000, exp: SEASON + 3 },
	});

	const override = spy.mock.calls
		.map(([args]) => args.contractOverride)
		.find((o) => o !== undefined);
	assert(override);
	assert.strictEqual(override.contract.clause, undefined);
	spy.mockRestore();
});
