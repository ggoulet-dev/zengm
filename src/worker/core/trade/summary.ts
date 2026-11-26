import { player, team } from "../index.ts";
import { idb } from "../../db/index.ts";
import { g, helpers } from "../../util/index.ts";
import type {
	Player,
	TradeSummary,
	TradeTeams,
} from "../../../common/types.ts";
import { last, orderBy } from "../../../common/utils.ts";
import isUntradable from "./isUntradable.ts";
import { bySport } from "../../../common/sportFunctions.ts";
import { capHit } from "../team/farm.hockey.ts";
import { getContractSummaryOrThrow } from "../contract/index.ts";
import { clausesEnabled } from "../player/clause.hockey.ts";
import { decideTradeConsent } from "./clauseConsent.hockey.ts";
import type { ConsentCache } from "./clauseConsent.hockey.ts";

// Minimum number of players a team must keep at each position for a trade to be allowed. Goalies are strict (nobody else can play there), skater positions are looser since the depth chart can shift players around.
const MIN_PLAYERS_BY_POS = bySport<Record<string, number> | undefined>({
	hockey: {
		C: 2,
		W: 4,
		D: 3,
		G: 2,
	},
	default: undefined,
});

const getTeamOvr = async (playersRaw: Player[]) => {
	const players = await player.formatAll(playersRaw, {
		attrs: ["injury", "value"],
		fuzz: true,
		ratings: ["ovr", "pos", "ovrs"],
		season: g.get("season"),
	});

	return team.ovr(players);
};

/**
 * Create a summary of the trade, for eventual display to the user.
 *
 * @memberOf core.trade
 * @param {Array.<Object>} teams Array of objects containing the assets for the two teams in the trade. The first object is for the user's team and the second is for the other team. Values in the objects are tid (team ID), pids (player IDs) and dpids (draft pick IDs).
 * @return {Promise.Object} Resolves to an object containing the trade summary.
 */
const summary = async (
	teams: TradeTeams,
	consentCache?: ConsentCache,
): Promise<TradeSummary> => {
	const tids = [teams[0].tid, teams[1].tid] as const;
	const pids = [teams[0].pids, teams[1].pids] as const;
	const dpids = [teams[0].dpids, teams[1].dpids] as const;
	const s: TradeSummary = {
		teams: [
			{
				name: "",
				ovrAfter: 0,
				ovrBefore: 0,
				payrollAfterTrade: 0,
				payrollBeforeTrade: 0,
				picks: [],
				total: 0,
				trade: [],
			},
			{
				name: "",
				ovrAfter: 0,
				ovrBefore: 0,
				payrollAfterTrade: 0,
				payrollBeforeTrade: 0,
				picks: [],
				total: 0,
				trade: [],
			},
		],
		warning: null,
	};

	// Calculate properties of the trade
	const playersAfter: [Player[], Player[]] = [[], []];
	const rostersBefore: [Player[], Player[]] = [[], []];

	// Salary cap charge of each side's outgoing players [millions]. Differs from s.teams[i].total when a farm player moves: his buried-contract relief travels with him, so the cap math must use cap hits while total keeps showing real salaries.
	const capHitTotals: [number, number] = [0, 0];

	for (const i of [0, 1] as const) {
		const playersBefore = await idb.cache.players.indexGetAll(
			"playersByTid",
			tids[i],
		);
		rostersBefore[i] = playersBefore;
		const playersOrdered = orderBy(
			playersBefore.filter(
				(p) => pids[i].includes(p.pid) && !isUntradable(p).untradable,
			),
			"valueFuzz",
			"desc",
		);
		capHitTotals[i] =
			playersOrdered.reduce(
				(memo, p) => memo + capHit(getContractSummaryOrThrow(p).amount, p.farm),
				0,
			) / 1000;
		const players = await player.formatAll(playersOrdered, {
			attrs: ["pid", "name", "contract", "draft"],
			season: g.get("season"),
		});
		s.teams[i].trade = players;
		s.teams[i].total = s.teams[i].trade.reduce(
			(memo, p) => memo + p.contract.amount,
			0,
		);

		const picks = await idb.cache.draftPicks.indexGetAll(
			"draftPicksByTid",
			tids[i],
		);
		for (const dp of picks) {
			if (dpids[i].includes(dp.dpid)) {
				s.teams[i].picks.push({
					dpid: dp.dpid,
					desc: await helpers.pickDesc(dp, "short"),
					pick: dp.pick,
					round: dp.round,
					season: dp.season,
				});
			}
		}

		const j = i === 0 ? 1 : 0;
		s.teams[j].ovrBefore = await getTeamOvr(playersBefore);

		playersAfter[j].push(
			...playersBefore.filter(
				(p) => !(pids[i].includes(p.pid) && !isUntradable(p).untradable),
			),
		);
		playersAfter[i].push(
			...playersBefore.filter(
				(p) => pids[i].includes(p.pid) && !isUntradable(p).untradable,
			),
		);
	}
	for (const i of [0, 1] as const) {
		s.teams[i].ovrAfter = await getTeamOvr(playersAfter[i]);
	}

	const overCap: [boolean, boolean] = [false, false];
	const ratios: [number, number] = [0, 0];
	for (const j of [0, 1] as const) {
		const k = j === 0 ? 1 : 0;
		s.teams[j].name = `${g.get("teamInfoCache")[tids[j]]?.region} ${
			g.get("teamInfoCache")[tids[j]]?.name
		}`;

		if (s.teams[j].total > 0) {
			ratios[j] = Math.floor((100 * s.teams[k].total) / s.teams[j].total);
		} else if (s.teams[k].total > 0) {
			ratios[j] = Infinity;
		} else {
			ratios[j] = 100;
		}

		s.teams[j].payrollBeforeTrade = (await team.getPayroll(tids[j])) / 1000;
		s.teams[j].payrollAfterTrade =
			s.teams[j].payrollBeforeTrade + capHitTotals[k] - capHitTotals[j];

		if (s.teams[j].payrollAfterTrade > g.get("salaryCap") / 1000) {
			overCap[j] = true;
		}
	}

	const softCapTradeSalaryMatch = g.get("softCapTradeSalaryMatch");

	const softCapCondition =
		g.get("salaryCapType") === "soft" &&
		((ratios[0] > softCapTradeSalaryMatch && overCap[0]) ||
			(ratios[1] > softCapTradeSalaryMatch && overCap[1]));

	const overCapAndIncreasing = (i: 0 | 1) =>
		overCap[i] && s.teams[i].payrollAfterTrade > s.teams[i].payrollBeforeTrade;

	const hardCapCondition =
		g.get("salaryCapType") === "hard" &&
		(overCapAndIncreasing(0) || overCapAndIncreasing(1));

	if (softCapCondition) {
		// Which team is at fault?;
		const j = ratios[0] > softCapTradeSalaryMatch ? 0 : 1;
		s.warning = `The ${s.teams[j].name} are over the salary cap, so the players it receives must have a combined salary of less than ${softCapTradeSalaryMatch}% of the salaries of the players it trades away.  Currently, that value is ${ratios[j]}%.`;
		s.warningAmount = ratios[j];
	} else if (hardCapCondition) {
		const j = overCapAndIncreasing(0) ? 0 : 1;
		const amountIncrease =
			s.teams[j].payrollAfterTrade - s.teams[j].payrollBeforeTrade;
		const amountOverCap =
			s.teams[j].payrollAfterTrade - g.get("salaryCap") / 1000;
		s.warning = `This trade is not allowed because it increases the payroll of the ${
			s.teams[j].name
		} by ${helpers.formatCurrency(
			amountIncrease,
			"M",
		)} and puts them over the salary cap by ${helpers.formatCurrency(
			amountOverCap,
			"M",
		)}.`;
		s.warningAmount = amountOverCap;
	}

	if (!s.warning && MIN_PLAYERS_BY_POS) {
		const countByPos = (players: Player[]) => {
			const counts: Record<string, number> = {};
			for (const p of players) {
				const pos = last(p.ratings).pos;
				counts[pos] = (counts[pos] ?? 0) + 1;
			}
			return counts;
		};

		for (const i of [0, 1] as const) {
			const j = i === 0 ? 1 : 0;

			const countsBefore = countByPos(rostersBefore[i]);

			// playersAfter is indexed by the other team, see the loop above
			const countsAfter = countByPos(playersAfter[j]);

			const problems: string[] = [];
			for (const [pos, min] of Object.entries(MIN_PLAYERS_BY_POS)) {
				const after = countsAfter[pos] ?? 0;
				const before = countsBefore[pos] ?? 0;

				// Only complain if this trade is what brings the team below the minimum, so a team with an already-broken roster can still make unrelated trades
				if (after < min && after < before) {
					problems.push(`${pos} (would have ${after}, needs ${min})`);
				}
			}

			if (problems.length > 0) {
				s.warning = `This trade is not allowed because it would leave the ${
					s.teams[i].name
				} with too few players at: ${problems.join(", ")}.`;
				break;
			}
		}
	}

	// Hockey contract clauses: a player with an active clause must agree to the destination
	if (!s.warning && clausesEnabled()) {
		for (const i of [0, 1] as const) {
			const j = i === 0 ? 1 : 0;
			const outgoing = rostersBefore[i].filter(
				(p) => pids[i].includes(p.pid) && !isUntradable(p).untradable,
			);
			for (const p of outgoing) {
				const consent = await decideTradeConsent(p, tids[j], consentCache);
				if (!consent.ok) {
					s.warning = consent.msg;
					break;
				}
			}
			if (s.warning) {
				break;
			}
		}
	}

	return s;
};

export default summary;
