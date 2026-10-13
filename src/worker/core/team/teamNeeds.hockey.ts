import { last } from "../../../common/utils.ts";
import {
	CONTENTION_PHASE_STATUS,
	TEAM_NEED_MAX,
	TEAM_NEED_MIN_GAP,
	TRADE_FIT_INJURY_MAX_GAMES,
	TRADE_FIT_DV_MAX,
	TRADE_FIT_DV_SCALE,
	TRADE_FIT_PHASE_WEIGHT,
} from "../../../common/constants.hockey.ts";
import type { Position } from "../../../common/types.hockey.ts";
import type { Player } from "../../../common/types.ts";
import { isOnFarm } from "./farm.hockey.ts";
import { weights } from "./ovr.hockey.ts";
import type { ContentionPhase } from "./contentionPhase.ts";

// Ovrs at each position, best first. Whole roster, so removing a starter exposes the next man.
export type Lineup = Record<Position, number[]>;

type PosOvr = { pos: Position; ovr: number };

const POS_LIST = Object.keys(weights) as Position[];

// Predicted MOV to team ovr points (see scale in ovr.hockey.ts)
const MOV_TO_OVR = 100 / 1.8;

// Replacement-level ranks behind the starting slots of the median lineup, so a removal still has someone to promote
const BENCH_RANKS = 3;

export const getPlayerPosOvr = (p: Pick<Player, "ratings">): PosOvr => {
	const ratings = last(p.ratings);
	const pos = ratings.pos as Position;
	return { pos, ovr: ratings.ovrs?.[pos] ?? ratings.ovr };
};

// Players who don't count toward the lineup: farm, or out long enough that the trade AI discounts them heavily anyway
export const isOutOfLineup = (p: Pick<Player, "injury" | "farm">) =>
	isOnFarm(p) || p.injury.gamesRemaining > TRADE_FIT_INJURY_MAX_GAMES;

export const buildLineup = (players: Player[]): Lineup => {
	const lineup: Lineup = { C: [], W: [], D: [], G: [] };
	for (const p of players) {
		if (isOutOfLineup(p)) {
			continue;
		}
		const { pos, ovr } = getPlayerPosOvr(p);
		lineup[pos]?.push(ovr);
	}
	for (const pos of POS_LIST) {
		lineup[pos].sort((a, b) => b - a);
	}
	return lineup;
};

const median = (values: number[]) => {
	const sorted = values.toSorted((a, b) => a - b);
	const mid = sorted.length / 2;
	return sorted.length % 2 === 0
		? (sorted[mid - 1]! + sorted[mid]!) / 2
		: sorted[Math.floor(mid)]!;
};

// Synthetic team made of the league median at each starting slot, with replacement level (the last starting slot) behind them
export const getMedianLineup = (lineups: Lineup[]): Lineup => {
	const medianLineup: Lineup = { C: [], W: [], D: [], G: [] };
	for (const pos of POS_LIST) {
		const numStarters = weights[pos].length;
		for (let i = 0; i < numStarters; i++) {
			const values = lineups.map((lineup) => lineup[pos][i] ?? 0);
			medianLineup[pos].push(values.length > 0 ? median(values) : 0);
		}
		for (let i = 0; i < BENCH_RANKS; i++) {
			medianLineup[pos].push(medianLineup[pos][numStarters - 1]!);
		}
	}
	return medianLineup;
};

// Ovr of a missing starter: the median team's last starting slot at that position
const getReplacement = (medianLineup: Lineup, pos: Position) =>
	medianLineup[pos][weights[pos].length - 1] ?? 0;

// Team ovr points contributed by the starting slots of one position
const posScore = (values: number[], pos: Position, replacement: number) => {
	let score = 0;
	for (const [i, weight] of weights[pos].entries()) {
		score += weight * (values[i] ?? replacement);
	}
	return score * MOV_TO_OVR;
};

const withChanges = (
	lineup: Lineup,
	remove: PosOvr[],
	add: PosOvr[],
): Lineup => {
	const output = { ...lineup };
	for (const pos of POS_LIST) {
		const removePos = remove.filter((p) => p.pos === pos);
		const addPos = add.filter((p) => p.pos === pos);
		if (removePos.length === 0 && addPos.length === 0) {
			continue;
		}

		const values = [...lineup[pos]];
		for (const { ovr } of removePos) {
			// Closest ovr, the cache can lag a rating change
			let closest = -1;
			for (const [i, value] of values.entries()) {
				if (
					closest < 0 ||
					Math.abs(value - ovr) < Math.abs(values[closest]! - ovr)
				) {
					closest = i;
				}
			}
			if (closest >= 0) {
				values.splice(closest, 1);
			}
		}
		values.push(...addPos.map((p) => p.ovr));
		values.sort((a, b) => b - a);
		output[pos] = values;
	}
	return output;
};

const scoreChange = (before: Lineup, after: Lineup, medianLineup: Lineup) => {
	let diff = 0;
	for (const pos of POS_LIST) {
		if (before[pos] !== after[pos]) {
			const replacement = getReplacement(medianLineup, pos);
			diff +=
				posScore(after[pos], pos, replacement) -
				posScore(before[pos], pos, replacement);
		}
	}
	return diff;
};

// Team ovr points the trade moves this lineup, minus what the same trade moves a median team. Both sides swap players one for one with their own lineup, so a median team scores exactly 0 and the term only reflects what this lineup lacks or has to spare. Players are bucketed by their listed position, like team ovr.
export const getTradeFit = (
	lineup: Lineup,
	medianLineup: Lineup,
	out: PosOvr[],
	incoming: PosOvr[],
) => {
	if (out.length === 0 && incoming.length === 0) {
		return 0;
	}

	const real = scoreChange(
		lineup,
		withChanges(lineup, out, incoming),
		medianLineup,
	);
	const expected = scoreChange(
		medianLineup,
		withChanges(medianLineup, out, incoming),
		medianLineup,
	);
	return real - expected;
};

export const getTradeFitDv = (
	fit: number,
	contentionPhase: ContentionPhase,
) => {
	const dv = TRADE_FIT_DV_SCALE * TRADE_FIT_PHASE_WEIGHT[contentionPhase] * fit;
	return Math.max(-TRADE_FIT_DV_MAX, Math.min(TRADE_FIT_DV_MAX, dv));
};

export type TeamNeed = {
	slot: string;
	deficit: number;
};

// Lineup groups reported as needs, as [label, position, first rank, last rank]. W and D are grouped (top-6 wingers, pairs) because a single winger slot is worth too little to name.
const NEED_GROUPS: [string, Position, number, number][] = [
	["C1", "C", 0, 0],
	["C2", "C", 1, 1],
	["C3", "C", 2, 2],
	["W top-6", "W", 0, 5],
	["D top-pair", "D", 0, 1],
	["D second-pair", "D", 2, 3],
	["G1", "G", 0, 0],
];

// A group is a need when its weighted mean shortfall to the league median reaches TEAM_NEED_MIN_GAP ovr points, the same bar for every group whatever its weight. Biggest team-ovr impact first, at most TEAM_NEED_MAX.
export const computeTeamNeeds = (
	lineup: Lineup,
	medianLineup: Lineup,
): TeamNeed[] => {
	const needs: TeamNeed[] = [];
	for (const [slot, pos, first, lastRank] of NEED_GROUPS) {
		const replacement = getReplacement(medianLineup, pos);
		let deficit = 0;
		let gapWeighted = 0;
		let weightSum = 0;
		for (let i = first; i <= lastRank; i++) {
			const gap = (medianLineup[pos][i] ?? 0) - (lineup[pos][i] ?? replacement);
			weightSum += weights[pos][i]!;
			if (gap > 0) {
				gapWeighted += gap * weights[pos][i]!;
				deficit += gap * weights[pos][i]! * MOV_TO_OVR;
			}
		}
		if (gapWeighted / weightSum >= TEAM_NEED_MIN_GAP) {
			needs.push({ slot, deficit });
		}
	}

	needs.sort((a, b) => b.deficit - a.deficit);
	return needs.slice(0, TEAM_NEED_MAX);
};

export const getStatusLabel = (contentionPhase: ContentionPhase | undefined) =>
	contentionPhase ? CONTENTION_PHASE_STATUS[contentionPhase] : undefined;

// Seller to buyer, for sorting
export const getStatusRank = (contentionPhase: ContentionPhase | undefined) =>
	contentionPhase
		? Object.keys(CONTENTION_PHASE_STATUS).indexOf(contentionPhase)
		: -1;
