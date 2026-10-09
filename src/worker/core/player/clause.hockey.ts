import { PHASE } from "../../../common/constants.ts";
import {
	CLAUSE_MIN_YEARS,
	CLAUSE_MNTC_LIST_FRACTION,
	CLAUSE_TIER_PCT,
	CLAUSE_WAIVE_PREMIUM,
} from "../../../common/constants.hockey.ts";
import { isSport } from "../../../common/sportFunctions.ts";
import { uniformSeed } from "../../../common/random.ts";
import { idb } from "../../db/index.ts";
import { g, helpers } from "../../util/index.ts";
import {
	countAccruedSeasons,
	RFA_UFA_ACCRUED_SEASONS,
	RFA_UFA_AGE,
} from "../freeAgents/rfa.hockey.ts";
import type {
	ContractClause,
	MoodTrait,
	Player,
} from "../../../common/types.ts";

export const clausesEnabled = () =>
	isSport("hockey") && g.get("contractClauses");

type PlayerLean = Pick<
	Player,
	"born" | "ratings" | "stats" | "rfaTid" | "contract" | "value"
>;

// NHL rule: a clause is in force from age 27 or 7 accrued seasons, whichever comes first
export const isClauseActive = (p: PlayerLean, season = g.get("season")) => {
	return (
		clausesEnabled() &&
		p.contract.clause !== undefined &&
		(season - p.born.year >= RFA_UFA_AGE ||
			countAccruedSeasons(p) >= RFA_UFA_ACCRUED_SEASONS)
	);
};

export const hasActiveClause = (p: PlayerLean, type?: ContractClause) => {
	return (
		isClauseActive(p) && (type === undefined || p.contract.clause === type)
	);
};

// Seasons the contract covers; same start rule as setContract (next season once the deadline has passed)
export const contractYears = (exp: number) => {
	return (
		exp -
		g.get("season") +
		(g.get("phase") <= PHASE.AFTER_TRADE_DEADLINE ? 1 : 0)
	);
};

// pool is the valueNoPot of every rostered player, sorted ascending
export const genClauseDemand = (
	p: PlayerLean & Pick<Player, "draft" | "valueNoPot">,
	{ exp, rookie }: { exp: number; rookie?: boolean },
	pool: number[],
): ContractClause | undefined => {
	if (!clausesEnabled() || rookie || p.draft.year === g.get("season")) {
		return;
	}

	const years = contractYears(exp);
	if (years < CLAUSE_MIN_YEARS) {
		return;
	}

	// A clause that would never activate during the contract is pointless
	if (
		exp - p.born.year < RFA_UFA_AGE &&
		countAccruedSeasons(p) + years < RFA_UFA_ACCRUED_SEASONS
	) {
		return;
	}

	let lo = 0;
	let hi = pool.length;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (pool[mid]! < p.valueNoPot) {
			lo = mid + 1;
		} else {
			hi = mid;
		}
	}
	const percentile = pool.length > 0 ? lo / pool.length : 0;

	if (percentile >= CLAUSE_TIER_PCT.NMC) {
		return "NMC";
	}
	if (percentile >= CLAUSE_TIER_PCT.NTC) {
		return "NTC";
	}
	if (percentile >= CLAUSE_TIER_PCT.MNTC) {
		return "MNTC";
	}
};

// Salary premium for signing a player without his clause [same unit as amount]
export const waivePremiumAmount = (
	amount: number,
	clause: ContractClause,
	moodTraits: MoodTrait[],
) => {
	let premium = CLAUSE_WAIVE_PREMIUM[clause];
	if (g.get("playerMoodTraits")) {
		if (moodTraits.includes("$")) {
			premium *= 0.75;
		}
		if (moodTraits.includes("L")) {
			premium *= 1.5;
		}
	}

	return helpers.roundContract(amount * (1 + premium));
};

// The least attractive teams (losing, small market) end up on a M-NTC list
export const genNoTradeTids = async (p: Pick<Player, "pid">, tid: number) => {
	const season = g.get("season");

	const teams = helpers
		.addPopRank(await idb.cache.teams.getAll())
		.filter((t) => !t.disabled && t.tid !== tid);
	const scored = [];
	for (const t of teams) {
		const teamSeasons = await idb.cache.teamSeasons.indexGetAll(
			"teamSeasonsByTidSeason",
			[
				[t.tid, season - 1],
				[t.tid, season],
			],
		);
		const ts =
			teamSeasons.find((ts2) => ts2.season === season - 1) ?? teamSeasons[0];
		const winp = ts ? helpers.calcWinp(ts) : 0.5;
		const market = 1 - (t.popRank - 1) / Math.max(1, teams.length);
		const noise = uniformSeed(p.pid * 1000 + t.tid + season) - 0.5;
		scored.push({ tid: t.tid, score: winp + 0.5 * market + 0.3 * noise });
	}
	scored.sort((a, b) => a.score - b.score);

	const numTeams = Math.round((teams.length + 1) * CLAUSE_MNTC_LIST_FRACTION);
	return scored.slice(0, numTeams).map((t) => t.tid);
};
