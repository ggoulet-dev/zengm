import { PHASE } from "../../../common/constants.ts";
import { CLAUSE_VALUE_PENALTY } from "../../../common/constants.hockey.ts";
import { clausesEnabled } from "../player/clause.hockey.ts";
import { draft, player, team, trade } from "../index.ts";
import { idb } from "../../db/index.ts";
import { g, helpers, local } from "../../util/index.ts";
import type {
	TradePickValues,
	PlayerContract,
	PlayerInjury,
	DraftPick,
} from "../../../common/types.ts";
import { getNumPicksPerRound } from "../trade/getPickValues.ts";
import { bySport, isSport } from "../../../common/sportFunctions.ts";
import { groupByUnique, last } from "../../../common/utils.ts";
import {
	computeContentionPhases,
	getPhaseAssetMultiplier,
	getPhaseContractsFactor,
	type ContentionPhase,
} from "./contentionPhase.ts";
import {
	buildLineup,
	getMedianLineup,
	getPlayerPosOvr,
	getTradeFit,
	getTradeFitDv,
	isOutOfLineup,
	computeTeamNeeds,
	type Lineup,
	type TeamNeed,
} from "./teamNeeds.hockey.ts";

type Asset =
	| {
			type: "player";
			value: number;
			contractValue: number;
			injury: PlayerInjury;
			age: number;
			justDrafted: boolean;
	  }
	| {
			type: "pick";
			value: number;
			contractValue: number;
			injury: PlayerInjury;
			age: number;
			dp: DraftPick;
			draftPick: number;
			draftYear: number;
	  };

type ValueScale = {
	mean: number;
	std: number;
};

type PosOvr = ReturnType<typeof getPlayerPosOvr>;

// Hockey: every trade constant (EXPONENT, the AI-AI dv floor, phase factors, the pick floor) was tuned on freshly created random-players leagues. Once farm and prospect players pile up on rosters (and in real-roster leagues, where NHL players and generated prospects sit far apart), the bimodal ovr distribution squeezes p.value: the spread of the players who dress fell from ~0.67 to ~0.45 after 3 seasons, which roughly halved what a star is worth. Values are standardized against the top of each roster and mapped back onto what a new random league produces for that same group.
const TOP_PLAYERS_PER_TEAM = 20;

// (p.value - 50) / 11 over the top 20 players by value of each team, new random-players leagues, 4 seeds
const RANDOM_LEAGUE_TOP_Z = {
	mean: 0.86,
	std: 0.67,
};

const getValueScale = (
	playersByTid: Map<number, { value: number }[]>,
): ValueScale | undefined => {
	const values: number[] = [];
	for (const players of playersByTid.values()) {
		const sorted = players.map((p) => p.value).sort((a, b) => b - a);
		values.push(...sorted.slice(0, TOP_PLAYERS_PER_TEAM));
	}
	if (values.length < 2) {
		return;
	}

	const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
	const std = Math.sqrt(
		values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length,
	);
	if (std === 0) {
		return;
	}

	return { mean, std };
};

const zscore = (value: number, valueScale: ValueScale | undefined) => {
	if (valueScale) {
		return (
			RANDOM_LEAGUE_TOP_Z.mean +
			(RANDOM_LEAGUE_TOP_Z.std * (value - valueScale.mean)) / valueScale.std
		);
	}

	// p.value is already normalized to mean 50 / std 11 by player.value, z-scoring it against the raw ovr distribution would normalize twice
	if (isSport("hockey")) {
		return (value - 50) / 11;
	}

	return (value - local.playerOvrMean) / local.playerOvrStd;
};

const ovrIndexToEstWinPercent = (teamOvrIndex: number) => {
	return (
		0.25 +
		(0.5 * (g.get("numActiveTeams") - 1 - teamOvrIndex)) /
			(g.get("numActiveTeams") - 1)
	);
};

const MIN_VALUE = bySport({
	baseball: -0.75,
	basketball: -0.5,
	football: -1,
	hockey: -0.5,
});
const MAX_VALUE = bySport({
	baseball: 2.5,
	basketball: 2,
	football: 3,
	hockey: 2,
});
const getContractValue = (
	contract: PlayerContract,
	normalizedValue: number,
) => {
	const season = g.get("season");
	const phase = g.get("phase");
	if (
		contract.exp === season ||
		(phase > PHASE.PLAYOFFS && contract.exp === season + 1)
	) {
		// Don't care about expiring contracts
		return 0;
	}

	const salaryCap = g.get("salaryCap");
	const normalizedContractAmount = contract.amount / salaryCap;

	const slope =
		(g.get("maxContract") / salaryCap - g.get("minContract") / salaryCap) /
		(MAX_VALUE - MIN_VALUE);

	// Hockey: no expected salary below the minimum. The value scale stretches the farm tail far below MIN_VALUE, and a buried or released minimum contract costs next to nothing
	const expectedAmount =
		slope *
		((isSport("hockey")
			? Math.max(normalizedValue, MIN_VALUE)
			: normalizedValue) -
			MIN_VALUE);

	// Hockey: a clause makes the contract less flexible, for whoever holds it
	const clausePenalty =
		clausesEnabled() && contract.clause
			? CLAUSE_VALUE_PENALTY[contract.clause]
			: 0;

	const contractValue =
		expectedAmount - normalizedContractAmount - clausePenalty;

	// Don't let contract value exceed 0.1, it's just a small boost or a big penalty
	return Math.min(contractValue, 0.1);
};

const getPlayers = async ({
	add,
	remove,
	roster,
	pidsAdd,
	pidsRemove,
	tid,
	tradingPartnerTid,
	contractOverride,
	valueScale,
	fitOut,
	fitIn,
}: {
	add: Asset[];
	remove: Asset[];
	roster: Asset[];
	pidsAdd: number[];
	pidsRemove: number[];
	tid: number;
	tradingPartnerTid?: number;
	contractOverride?: { pid: number; contract: PlayerContract };
	valueScale: ValueScale | undefined;

	// Hockey: lineup moves of the trade, see getTradeFit
	fitOut: PosOvr[];
	fitIn: PosOvr[];
}) => {
	const season = g.get("season");
	const phase = g.get("phase");
	const difficultyFudgeFactor = helpers.bound(
		1 + 0.1 * g.get("difficulty"),
		0,
		Infinity,
	); // 2.5% bonus for easy, 2.5% penalty for hard, 10% penalty for insane

	// Fudge factor for AI overvaluing its own players
	const fudgeFactor =
		(tid !== g.get("userTid") && tradingPartnerTid !== g.get("userTid")
			? 1.05
			: 1) * difficultyFudgeFactor;

	// Get roster and players to remove
	const players = await idb.cache.players.indexGetAll("playersByTid", tid);

	for (const p of players) {
		const value = zscore(p.value, valueScale);
		if (!pidsRemove.includes(p.pid)) {
			roster.push({
				type: "player",
				value,
				contractValue: getContractValue(p.contract, value),
				injury: p.injury,
				age: g.get("season") - p.born.year,
				justDrafted: helpers.justDrafted(p, phase, season),
			});
		} else {
			if (isSport("hockey") && !isOutOfLineup(p)) {
				fitOut.push(getPlayerPosOvr(p));
			}

			// Only apply fudge factor to positive assets
			let fudgedValue = value;
			if (fudgedValue > 0) {
				fudgedValue *= fudgeFactor;
			}

			remove.push({
				type: "player",
				value: fudgedValue,
				contractValue: getContractValue(p.contract, value),
				injury: p.injury,
				age: g.get("season") - p.born.year,
				justDrafted: helpers.justDrafted(p, phase, season),
			});
		}
	}

	// Get players to add
	for (const pid of pidsAdd) {
		const p = await idb.cache.players.get(pid);
		if (p) {
			if (isSport("hockey") && !isOutOfLineup(p)) {
				fitIn.push(getPlayerPosOvr(p));
			}

			const value = zscore(p.value, valueScale);
			const contract =
				contractOverride && contractOverride.pid === pid
					? contractOverride.contract
					: p.contract;

			add.push({
				type: "player",
				value,
				contractValue: getContractValue(contract, value),
				injury: p.injury,
				age: g.get("season") - p.born.year,
				justDrafted: helpers.justDrafted(p, phase, season),
			});
		}
	}
};

const getPickNumber = async (
	cache: ValueChangeCache,
	dp: DraftPick,
	season: number,
	pidsAdd: number[],
	pidsRemove: number[],
	tid: number,
	tradingPartnerTid?: number,
) => {
	const numPicksPerRound = getNumPicksPerRound();

	let estPick: number;
	if (dp.pick > 0) {
		estPick = dp.pick;
	} else {
		let temp = cache.estPicks[dp.originalTid];

		// Used to know when to overvalue own pick
		const tradeWithUser = tradingPartnerTid === g.get("userTid");

		// if trading with the user, make sure the AI pick is accurately judged
		// based on what players are outgoing in the trade
		// and just use the cached estimated pick if no players are being exchanged
		if (
			tid !== g.get("userTid") &&
			dp.originalTid === tid &&
			tradeWithUser &&
			pidsAdd.length + pidsRemove.length > 0
		) {
			temp = await getModifiedPickRank(cache, tid, pidsAdd, pidsRemove);
		}
		estPick = temp !== undefined ? temp : numPicksPerRound / 2;

		// tid rather than originalTid, because it's about what the user can control
		const usersPick = dp.tid === g.get("userTid");

		// For future draft picks, add some uncertainty. Hockey regresses closer to the middle: 0.25 priced every far-future AI pick like a top-8 pick, and against the user's 0.75 the same standing was worth 15+ slots more in AI hands
		const regressionTarget =
			(usersPick
				? bySport({ hockey: 0.6, default: 0.75 })
				: bySport({ hockey: 0.4, default: 0.25 })) * numPicksPerRound;

		// Anti-exploit shift of projected slots when trading with the user, smaller in hockey for the same reason
		const userTradeSlotShift =
			numPicksPerRound / bySport({ hockey: 8, default: 3.5 });

		// Never let this improve the future projection of user's picks
		let seasons = helpers.bound(season - g.get("season"), 0, 5);
		if (tradeWithUser && seasons > 0) {
			// When trading with the user, expect things to change rapidly
			seasons = helpers.bound(seasons + 1, 0, 5);
		}

		if (seasons === 0 && g.get("phase") < PHASE.PLAYOFFS) {
			// Would be better to base on fraction of season completed, but oh well
			seasons += 0.5;
		}

		// Weighted average of estPicks and regressionTarget
		estPick = Math.round(
			(estPick * (5 - seasons)) / 5 + (regressionTarget * seasons) / 5,
		);

		if (tradeWithUser && seasons > 0) {
			if (usersPick) {
				// Penalty for user draft picks
				const difficultyFactor = 1 + 1.5 * g.get("difficulty");
				estPick = helpers.bound(
					Math.round((estPick + userTradeSlotShift) * difficultyFactor),
					1,
					numPicksPerRound,
				);
			} else {
				// Bonus for AI draft picks
				estPick = helpers.bound(
					Math.round(estPick - userTradeSlotShift),
					1,
					numPicksPerRound,
				);
			}
		}
	}

	estPick += numPicksPerRound * (dp.round - 1);

	return estPick;
};

const getPickInfo = async (
	cache: ValueChangeCache,
	dp: DraftPick,
	rookieSalaries: any,
	pidsAdd: number[],
	pidsRemove: number[],
	tid: number,
	tradingPartnerTid?: number,
): Promise<Asset> => {
	const season =
		dp.season === "fantasy" || dp.season === "expansion"
			? g.get("season")
			: dp.season;

	const estPick = await getPickNumber(
		cache,
		dp,
		season,
		pidsAdd,
		pidsRemove,
		tid,
		tradingPartnerTid,
	);

	const getEstValue = (pick: number) => {
		let value;
		const valuesTemp = cache.estValues[season];
		if (valuesTemp) {
			value = valuesTemp[pick - 1];
		}
		if (value === undefined) {
			value = cache.estValues.default[pick - 1];
		}
		if (value === undefined) {
			value = cache.estValues.default.at(-1);
		}
		if (value === undefined) {
			value = 20;
		}
		return value;
	};

	let value;
	if (isSport("hockey") && dp.pick === 0) {
		// Projected slot is uncertain until the lottery sets dp.pick, so price the expected prospect over nearby slots (triangular weights, within the round). Otherwise a generational #1 prospect makes the projected #1 pick worth several times the projected #2.
		const numPicksPerRound = getNumPicksPerRound();
		const roundStart = numPicksPerRound * (dp.round - 1) + 1;
		const roundEnd = numPicksPerRound * dp.round;
		const halfWidth = season === g.get("season") ? 2 : 4;
		let sum = 0;
		let sumWeights = 0;
		for (
			let pick = Math.max(roundStart, estPick - halfWidth);
			pick <= Math.min(roundEnd, estPick + halfWidth);
			pick++
		) {
			const weight = halfWidth + 1 - Math.abs(pick - estPick);
			sum += weight * getEstValue(pick);
			sumWeights += weight;
		}
		value = sum / sumWeights;
	} else {
		value = getEstValue(estPick);
	}

	value = zscore(value, cache.valueScale);

	let contractValue = getContractValue(
		{
			amount: rookieSalaries[estPick - 1],
			exp: season + 2,
		},
		value,
	);

	// Since rookies can be cut after the draft, value of a draft pick can't be negative
	if (isSport("hockey")) {
		// Smooth positive floor instead of a flat 0.1, so later picks keep their order (rounds 2-7 were all exactly 0.1, same as a fringe NHL player)
		const FLOOR_JOIN = 0.2;
		if (value < FLOOR_JOIN) {
			value = FLOOR_JOIN * Math.exp((value - FLOOR_JOIN) / 0.5);
		}
	} else {
		value = Math.max(0.1, value);
	}
	contractValue = Math.max(0, contractValue);

	// Ensure there are no tied pick values. Relative in hockey, the smooth floor gets small enough that an absolute offset could make deep picks negative
	if (isSport("hockey")) {
		value *= 1 - estPick * 1e-9;
	} else {
		value -= estPick * 1e-10;
	}

	return {
		type: "pick",
		value,
		contractValue,
		injury: {
			type: "Healthy",
			gamesRemaining: 0,
		},
		dp,

		// Would be better to store age in estValues, but oh well
		age: 20,
		draftPick: estPick,
		draftYear: season,
	};
};

const getPicks = async ({
	cache,
	add,
	remove,
	pidsAdd,
	pidsRemove,
	dpidsAdd,
	dpidsRemove,
	tid,
	tradingPartnerTid,
}: {
	cache: ValueChangeCache;
	add: Asset[];
	remove: Asset[];
	pidsAdd: number[];
	pidsRemove: number[];
	dpidsAdd: number[];
	dpidsRemove: number[];
	tid: number;
	tradingPartnerTid?: number;
}) => {
	// For each draft pick, estimate its value based on the recent performance of the team
	if (dpidsAdd.length > 0 || dpidsRemove.length > 0) {
		const rookieSalaries = draft.getRookieSalaries();

		for (const dpid of dpidsAdd) {
			const dp = await idb.cache.draftPicks.get(dpid);
			if (!dp) {
				continue;
			}

			const pickInfo = await getPickInfo(
				cache,
				dp,
				rookieSalaries,
				pidsAdd,
				pidsRemove,
				tid,
				tradingPartnerTid,
			);
			add.push(pickInfo);
		}

		for (const dpid of dpidsRemove) {
			const dp = await idb.cache.draftPicks.get(dpid);
			if (!dp) {
				continue;
			}

			const pickInfo = await getPickInfo(
				cache,
				dp,
				rookieSalaries,
				pidsAdd,
				pidsRemove,
				tid,
				tradingPartnerTid,
			);
			remove.push(pickInfo);
		}

		// Be wary about giving away too many 1st round draft picks!
		if (remove.length > 0) {
			// More value for individual players in basketball, similar to EXPONENT
			const SPORT_FACTOR = bySport({
				baseball: 2.5,
				basketball: 5,
				hockey: 2.5,
				football: 2.5,
			});

			const firstRoundPicks = [];
			const otherPicks = [];
			for (const asset of remove) {
				if (asset.type === "pick") {
					if (asset.dp.round === 1) {
						firstRoundPicks.push(asset);
					} else {
						otherPicks.push(asset);
					}
				}
			}

			// If there are more than 2 picks in the trade, make them a bit more valuable to the AI
			const numBeyond2 = firstRoundPicks.length - 2;
			if (numBeyond2 > 0) {
				for (const pick of firstRoundPicks) {
					if (pick.value > 0) {
						pick.value *= 1 + numBeyond2 / SPORT_FACTOR;
					}
				}
			}

			// Similar but less extreme for other picks
			const numBeyond2Other = otherPicks.length - 2;
			if (numBeyond2Other > 0) {
				for (const pick of otherPicks) {
					if (pick.value > 0) {
						pick.value *= 1 + numBeyond2 / (SPORT_FACTOR * pick.dp.round);
					}
				}
			}
		}
	}
};

export const EXPONENT = bySport({
	baseball: 3,
	basketball: 7,
	football: 3,
	hockey: 3.5,
});

const sumValues = (
	players: Asset[],
	strategy: string,
	tid: number,
	includeInjuries = false,
	contentionPhase?: ContentionPhase,
) => {
	if (players.length === 0) {
		return 0;
	}

	const season = g.get("season");
	const phase = g.get("phase");

	return players.reduce((memo, p) => {
		let playerValue = p.value;

		const treatAsFutureDraftPick =
			p.type === "pick" && (season !== p.draftYear || phase <= PHASE.PLAYOFFS);

		// These factors don't make sense for negative value players!!!
		let phaseFactor = 1;
		if (contentionPhase) {
			// Hockey: NHL-style lifecycle phase instead of the binary strategy. Applied AFTER the exponent below, so a factor of 1.25 means this asset is worth 25% more to this team - applying it before the exponent would amplify it to 1.25^EXPONENT and turn star trades into massive value transfers to whichever team initiated.
			if (playerValue > 0) {
				phaseFactor = getPhaseAssetMultiplier(contentionPhase, {
					age: p.age,
					treatAsFutureDraftPick,
				});
			}
		} else if (strategy === "rebuilding") {
			// Value young/cheap players and draft picks more. Penalize expensive/old players
			if (treatAsFutureDraftPick) {
				playerValue *= 1.1;
			} else if (p.age <= 19) {
				playerValue *= 1.075;
			} else if (p.age === 20) {
				playerValue *= 1.05;
			} else if (p.age === 21) {
				playerValue *= 1.0375;
			} else if (p.age === 22) {
				playerValue *= 1.025;
			} else if (p.age === 23) {
				playerValue *= 1.0125;
			} else if (p.age === 27) {
				playerValue *= 0.975;
			} else if (p.age === 28) {
				playerValue *= 0.95;
			} else if (p.age >= 29) {
				playerValue *= 0.9;
			}
		} else if (strategy === "contending") {
			// Much of the value for these players comes from potential, which we don't really care about
			if (treatAsFutureDraftPick) {
				playerValue *= 0.825;
			} else if (p.age <= 19) {
				playerValue *= 0.8;
			} else if (p.age === 20) {
				playerValue *= 0.825;
			} else if (p.age === 21) {
				playerValue *= 0.85;
			} else if (p.age === 22) {
				playerValue *= 0.875;
			} else if (p.age === 23) {
				playerValue *= 0.925;
			} else if (p.age === 24) {
				playerValue *= 0.95;
			}
		}

		// Normalize for injuries
		if (includeInjuries && tid !== g.get("userTid")) {
			if (p.injury.gamesRemaining > 75) {
				playerValue -= playerValue * 0.75;
			} else {
				playerValue -= (playerValue * p.injury.gamesRemaining) / 100;
			}
		}

		// Really bad players will just get no PT, but don't to count them as 0 because then AI thinks it can't find a trade
		if (playerValue < 0) {
			// Hockey: bounded for the same reason as in getContractValue, farm players far below the dressed roster would otherwise be priced as real liabilities
			if (isSport("hockey")) {
				playerValue = Math.max(playerValue, -1);
			}
			playerValue /= 20;
		}

		const contractsFactor = contentionPhase
			? getPhaseContractsFactor(contentionPhase)
			: strategy === "rebuilding"
				? 2
				: 0.5;
		playerValue += contractsFactor * p.contractValue;

		// if a player was just drafted and can be released, they shouldn't have negative value
		if (p.type == "player" && p.justDrafted) {
			playerValue = Math.max(0, playerValue);
		}

		return (
			memo +
			phaseFactor * (playerValue > 1 ? playerValue ** EXPONENT : playerValue)
		);
	}, 0);
};

export const getEstPicks = async (
	teamOvrsSorted: { ovr: number; tid: number }[],
) => {
	const teams = (await idb.cache.teams.getAll()).filter((t) => !t.disabled);

	const allTeamSeasons = await idb.cache.teamSeasons.indexGetAll(
		"teamSeasonsBySeasonTid",
		[[g.get("season")], [g.get("season"), "Z"]],
	);

	let gp = 0;

	// Estimate the order of the picks by team
	const wps = teams.map((t) => {
		let teamOvrIndex = teamOvrsSorted.findIndex((t2) => t2.tid === t.tid);
		if (teamOvrIndex < 0) {
			// This happens if a team has no players on it - just assume they are the worst
			teamOvrIndex = teamOvrsSorted.length - 1;
		}

		// 25% to 75% based on rank
		const teamOvrWinp = ovrIndexToEstWinPercent(teamOvrIndex);

		const teamSeasons = allTeamSeasons.filter(
			(teamSeason) => teamSeason.tid === t.tid,
		);
		let record: [number, number];

		if (!teamSeasons[0]) {
			// Expansion team?
			record = [0, 0];
		} else {
			const teamSeason = teamSeasons[0];
			record = [teamSeason.won, teamSeason.lost];
		}

		gp = record[0] + record[1];

		const seasonFraction = gp / g.get("numGames");

		return {
			tid: t.tid,
			// Weighted average of current season record and team rating, based on how much of the current season is complete
			wp:
				gp === 0
					? teamOvrWinp
					: seasonFraction * (record[0] / gp) +
						(1 - seasonFraction) * teamOvrWinp,
		};
	});

	// Get rank order of wps http://stackoverflow.com/a/14834599/786644
	wps.sort((a, b) => a.wp - b.wp);

	// For each team, what is their estimated draft position?
	const estPicks: Record<number, number> = {};
	for (const [i, wp] of wps.entries()) {
		estPicks[wp.tid] = i + 1;
	}

	return {
		estPicks,
		wps,
	};
};

type ValueChangeCache = {
	estPicks: Record<number, number>;
	estValues: TradePickValues;
	teamOvrs: {
		tid: number;
		ovr: number;
	}[];
	wps: {
		tid: number;
		wp: number;
	}[];

	// Hockey only, undefined for other sports. Can also miss a tid (team with an empty roster), in which case the binary strategy is used as fallback.
	contentionPhases: Record<number, ContentionPhase> | undefined;

	// Hockey only, see zscore
	valueScale: ValueScale | undefined;

	// Hockey only, undefined for other sports. Dressing players of each team, and the league median at each position and rank, see getTradeFit.
	lineups: Record<number, Lineup> | undefined;
	medianLineup: Lineup | undefined;
};

type ToUpdate = {
	draft: boolean;

	// false - no update. "all" - update all teams. number[] = update only these specific teams
	teams: false | "all" | number[];
};

// tradingPartnerTid is currently just used to determine if this is a trade with the user, so additional fuzz can be applied
export class ValueChangeCalculator {
	private cache: ValueChangeCache | undefined;
	private toUpdate: ToUpdate = {
		draft: true,
		teams: "all",
	};

	private async init() {
		await player.updateOvrMeanStd();
		return this.getUpdatedCache();
	}

	private async getUpdatedCache() {
		const toUpdate = { ...this.toUpdate };
		this.toUpdate = { draft: false, teams: false };

		const estValues =
			toUpdate.draft || !this.cache
				? await trade.getPickValues()
				: this.cache.estValues;

		if (toUpdate.teams || !this.cache) {
			const playersByTid = Map.groupBy(
				await idb.cache.players.indexGetAll("playersByTid", [0, Infinity]),
				(p) => p.tid,
			);
			const teamOvrs: {
				tid: number;
				ovr: number;
			}[] = [];
			let prevTeamOvrsByTid;
			for (const [tid, players] of playersByTid) {
				let row;
				if (
					this.cache &&
					Array.isArray(toUpdate.teams) &&
					!toUpdate.teams.includes(tid)
				) {
					if (!prevTeamOvrsByTid) {
						prevTeamOvrsByTid = groupByUnique(this.cache.teamOvrs, "tid");
					}
					row = prevTeamOvrsByTid[tid];
				}

				if (row === undefined) {
					const ovr = team.ovr(
						players.map((p) => ({
							pid: p.pid,
							injury: p.injury,
							value: p.value,
							ratings: {
								ovr: last(p.ratings).ovr,
								ovrs: last(p.ratings).ovrs,
								pos: last(p.ratings).pos,
							},
						})),
					);

					row = { tid, ovr };
				}

				teamOvrs.push(row);
			}
			teamOvrs.sort((a, b) => b.ovr - a.ovr);

			const { estPicks, wps } = await getEstPicks(teamOvrs);

			const contentionPhases = isSport("hockey")
				? await computeContentionPhases(playersByTid, wps)
				: undefined;

			const valueScale = isSport("hockey")
				? getValueScale(playersByTid)
				: undefined;

			let lineups: Record<number, Lineup> | undefined;
			let medianLineup: Lineup | undefined;
			if (isSport("hockey")) {
				lineups = {};
				for (const [tid, players] of playersByTid) {
					const prevLineup =
						this.cache && Array.isArray(toUpdate.teams)
							? this.cache.lineups?.[tid]
							: undefined;
					lineups[tid] =
						prevLineup && !(toUpdate.teams as number[]).includes(tid)
							? prevLineup
							: buildLineup(players);
				}
				medianLineup = getMedianLineup(Object.values(lineups));
			}

			return {
				estPicks,
				estValues,
				teamOvrs,
				wps,
				contentionPhases,
				valueScale,
				lineups,
				medianLineup,
			};
		} else {
			return {
				...this.cache,
				estValues,
			};
		}
	}

	invalidateCache(toUpdate: Partial<ToUpdate>) {
		// Merge with existing this.toUpdate - probably never matters vs overwriting, but just to be sure
		if (toUpdate.draft !== undefined) {
			this.toUpdate.draft = this.toUpdate.draft || toUpdate.draft;
		}
		if (toUpdate.teams === "all") {
			this.toUpdate.teams = "all";
		} else if (Array.isArray(toUpdate.teams)) {
			if (Array.isArray(this.toUpdate.teams)) {
				this.toUpdate.teams = Array.from(
					new Set([...this.toUpdate.teams, ...toUpdate.teams]),
				);
			} else if (this.toUpdate.teams === false) {
				this.toUpdate.teams = toUpdate.teams;
			}
		}
	}

	private async ensureCache() {
		if (!this.cache) {
			this.cache = await this.init();
		} else if (this.toUpdate.draft || this.toUpdate.teams) {
			this.cache = await this.getUpdatedCache();
		}

		return this.cache;
	}

	async getContentionPhase(tid: number): Promise<ContentionPhase | undefined> {
		const cache = await this.ensureCache();
		return cache.contentionPhases?.[tid];
	}

	// Hockey only
	async getTeamNeeds(tid: number): Promise<TeamNeed[]> {
		const cache = await this.ensureCache();
		const lineup = cache.lineups?.[tid];
		return lineup && cache.medianLineup
			? computeTeamNeeds(lineup, cache.medianLineup)
			: [];
	}

	async evaluate({
		tid,
		pidsAdd,
		pidsRemove,
		dpidsAdd,
		dpidsRemove,
		tradingPartnerTid,
		contractOverride,
		tradeFit,
	}: {
		tid: number;
		pidsAdd: number[];
		pidsRemove: number[];
		dpidsAdd: number[];
		dpidsRemove: number[];
		tradingPartnerTid: number | undefined;
		contractOverride?: { pid: number; contract: PlayerContract };

		// Hockey: price what the trade does to the lineup, for trade paths only
		tradeFit?: boolean;
	}): Promise<number> {
		this.cache = await this.ensureCache();

		// Get value and skills for each player on team or involved in the proposed transaction
		const roster: Asset[] = [];
		const add: Asset[] = [];
		const remove: Asset[] = [];
		const t = await idb.cache.teams.get(tid);

		if (!t) {
			throw new Error("Invalid team");
		}

		const strategy = t.strategy;
		const fitOut: PosOvr[] = [];
		const fitIn: PosOvr[] = [];

		await getPlayers({
			add,
			remove,
			roster,
			pidsAdd,
			pidsRemove,
			tid,
			tradingPartnerTid,
			contractOverride,
			valueScale: this.cache.valueScale,
			fitOut,
			fitIn,
		});
		await getPicks({
			cache: this.cache,
			add,
			remove,
			pidsAdd,
			pidsRemove,
			dpidsAdd,
			dpidsRemove,
			tid,
			tradingPartnerTid,
		});

		const contentionPhase = this.cache.contentionPhases?.[tid];

		// console.log("ADD");
		const valuesAdd = sumValues(add, strategy, tid, true, contentionPhase);
		// console.log("Total", valuesAdd);

		// console.log("REMOVE");
		const valuesRemove = sumValues(
			remove,
			strategy,
			tid,
			false,
			contentionPhase,
		);
		// console.log("Total", valuesRemove);

		let dvFit = 0;
		const lineup = this.cache.lineups?.[tid];
		if (tradeFit && contentionPhase && lineup && this.cache.medianLineup) {
			dvFit = getTradeFitDv(
				getTradeFit(lineup, this.cache.medianLineup, fitOut, fitIn),
				contentionPhase,
			);
		}

		return valuesAdd - valuesRemove + dvFit;
	}

	// Value of each asset to tid on its own, on the same scale as evaluate (without the lineup fit and multi-pick adjustments, which depend on the whole package)
	async assetValues({
		tid,
		tradingPartnerTid,
		pidsAdd,
		pidsRemove,
		dpidsAdd,
		dpidsRemove,
	}: {
		tid: number;
		tradingPartnerTid: number | undefined;
		pidsAdd: number[];
		pidsRemove: number[];
		dpidsAdd: number[];
		dpidsRemove: number[];
	}) {
		this.cache = await this.ensureCache();

		const t = await idb.cache.teams.get(tid);
		if (!t) {
			throw new Error("Invalid team");
		}
		const contentionPhase = this.cache.contentionPhases?.[tid];

		const valueOf = async (key: "pid" | "dpid", id: number, isAdd: boolean) => {
			const add: Asset[] = [];
			const remove: Asset[] = [];
			const idsAdd = isAdd ? [id] : [];
			const idsRemove = isAdd ? [] : [id];
			if (key === "pid") {
				await getPlayers({
					add,
					remove,
					roster: [],
					pidsAdd: idsAdd,
					pidsRemove: idsRemove,
					tid,
					tradingPartnerTid,
					valueScale: this.cache!.valueScale,
					fitOut: [],
					fitIn: [],
				});
			} else {
				await getPicks({
					cache: this.cache!,
					add,
					remove,
					pidsAdd: [],
					pidsRemove: [],
					dpidsAdd: idsAdd,
					dpidsRemove: idsRemove,
					tid,
					tradingPartnerTid,
				});
			}
			return sumValues(
				isAdd ? add : remove,
				t.strategy,
				tid,
				isAdd,
				contentionPhase,
			);
		};

		const pids: Record<number, number> = {};
		const dpids: Record<number, number> = {};
		for (const pid of pidsAdd) {
			pids[pid] = await valueOf("pid", pid, true);
		}
		for (const pid of pidsRemove) {
			pids[pid] = await valueOf("pid", pid, false);
		}
		for (const dpid of dpidsAdd) {
			dpids[dpid] = await valueOf("dpid", dpid, true);
		}
		for (const dpid of dpidsRemove) {
			dpids[dpid] = await valueOf("dpid", dpid, false);
		}

		return { pids, dpids };
	}
}

const getModifiedPickRank = async (
	cache: ValueChangeCache,
	tid: number,
	pidsAdd: number[],
	pidsRemove: number[],
) => {
	// later we need to find the new ranks of this team's ovr/estimated win%
	// it's cleaner to determine this by temporarily removing the old team info from the cached lists
	const newTeamOvrs = cache.teamOvrs.filter((t) => t.tid !== tid);
	const newWps = cache.wps.filter((w) => w.tid !== tid);

	const teamSeason = await idb.cache.teamSeasons.indexGet(
		"teamSeasonsBySeasonTid",
		[g.get("season"), tid],
	);
	const gp = teamSeason ? helpers.getTeamSeasonGp(teamSeason) : 0;
	const seasonFraction = gp / g.get("numGames");

	const players = await idb.cache.players.indexGetAll("playersByTid", tid);
	const playersAfterTrade = players.filter((p) => !pidsRemove.includes(p.pid));
	for (const pid of pidsAdd) {
		const p = await idb.cache.players.get(pid);
		if (p) {
			playersAfterTrade.push(p);
		}
	}
	const playerRatings = playersAfterTrade.map((p) => ({
		pid: p.pid,
		injury: p.injury,
		value: p.value,
		ratings: {
			ovr: last(p.ratings).ovr,
			ovrs: last(p.ratings).ovrs,
			pos: last(p.ratings).pos,
		},
	}));

	const newTeamOvr = team.ovr(playerRatings);
	let newTeamOvrIndex = newTeamOvrs.findIndex((t) => t.ovr < newTeamOvr);
	if (newTeamOvrIndex === -1) {
		// Worst Team (no -1 because we already removed this team from newTeamOvrs)
		newTeamOvrIndex = newTeamOvrs.length;
	}

	const newTeamOvrWinp = ovrIndexToEstWinPercent(newTeamOvrIndex);
	const newWp =
		gp === 0
			? newTeamOvrWinp
			: seasonFraction * ((teamSeason?.won ?? 0) / gp) +
				(1 - seasonFraction) * newTeamOvrWinp;

	let newRank = newWps.findIndex((w) => newWp < w.wp);
	if (newRank === -1) {
		// Best Team (no -1 because we already removed this team from newTeamOvrs)
		newRank = newWps.length;
	}
	newRank += 1; // Index to rank

	return newRank;
};
