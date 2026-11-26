import {
	CLAUSE_MIN_YEARS,
	CLAUSE_MNTC_LIST_FRACTION,
	CLAUSE_TIER_PCT,
	CLAUSE_WAIVE_PREMIUM,
} from "../../../common/constants.hockey.ts";
import { getCurrentContract } from "../../../common/contracts.ts";
import { uniformSeed } from "../../../common/random.ts";
import { idb } from "../../db/index.ts";
import { g, helpers } from "../../util/index.ts";
import { getContractStartSeason } from "../../util/getContractStartSeason.ts";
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
	__SPORT === "hockey" && g.get("contractClauses");

type PlayerLean = Pick<
	Player,
	"born" | "ratings" | "stats" | "contracts" | "contractDemand" | "tid"
>;

// NHL rule: a clause is in force from age 27 or 7 accrued seasons, whichever comes first
export const isClauseActive = (p: PlayerLean, season = g.get("season")) => {
	return (
		clausesEnabled() &&
		getCurrentContract(p)?.clause !== undefined &&
		(season - p.born.year >= RFA_UFA_AGE ||
			countAccruedSeasons(p) >= RFA_UFA_ACCRUED_SEASONS)
	);
};

export const hasActiveClause = (p: PlayerLean, type?: ContractClause) => {
	return (
		isClauseActive(p) &&
		(type === undefined || getCurrentContract(p)?.clause === type)
	);
};

// Seasons a contract signed now would cover
export const contractYears = (exp: number) => {
	return exp - getContractStartSeason() + 1;
};

// pool is the valueNoPot of every rostered player, sorted ascending
export const genClauseDemand = (
	p: Pick<Player, "born" | "ratings" | "stats" | "draft" | "valueNoPot">,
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

// M-NTC list for the current contract, if it doesn't have one yet
export const ensureNoTradeTids = async (
	p: Pick<Player, "pid" | "tid" | "contracts" | "contractDemand">,
) => {
	const contract = getCurrentContract(p);
	if (
		clausesEnabled() &&
		contract?.clause === "MNTC" &&
		!contract.noTradeTids
	) {
		contract.noTradeTids = await genNoTradeTids(p, p.tid);
	}
};
