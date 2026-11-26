import { CLAUSE_CONSENT_THRESHOLD } from "../../../common/constants.hockey.ts";
import { getCurrentContract } from "../../../common/contracts.ts";
import { uniformSeed } from "../../../common/random.ts";
import { g } from "../../util/index.ts";
import { clausesEnabled, hasActiveClause } from "../player/clause.hockey.ts";
import moodComponents from "../player/moodComponents.ts";
import type { Player } from "../../../common/types.ts";

type Consent = { ok: true } | { ok: false; msg: string };

// Lives for one operation (a trade evaluation, an AI trade round), so each player/destination pair is decided once
export type ConsentCache = Map<string, Promise<Consent>>;

// How much the player likes a team, from the mood components that describe the place itself
const destinationScore = async (p: Player, tid: number) => {
	const c = await moodComponents(p, tid);
	return (
		c.teamPerformance +
		c.hype +
		0.5 * c.marketSize +
		0.5 * c.facilities +
		c.relatives
	);
};

const decide = async (p: Player, toTid: number): Promise<Consent> => {
	const contract = getCurrentContract(p);
	const clause = contract?.clause;
	const info = g.get("teamInfoCache")[toTid];
	const teamName = `${info?.region} ${info?.name}`;

	if (clause === "MNTC") {
		if (contract?.noTradeTids?.includes(toTid)) {
			return {
				ok: false,
				msg: `${p.firstName} ${p.lastName}'s modified no-trade clause lists the ${teamName} as a team he will not accept a trade to.`,
			};
		}
		return { ok: true };
	}

	const s =
		(await destinationScore(p, toTid)) -
		0.5 * (await destinationScore(p, p.tid));
	const prob =
		1 /
		(1 + Math.exp(-(s - CLAUSE_CONSENT_THRESHOLD[clause as "NTC" | "NMC"])));
	const roll = uniformSeed(p.pid * 1000003 + toTid * 7919 + g.get("season"));
	if (roll < prob) {
		return { ok: true };
	}

	return {
		ok: false,
		msg: `${p.firstName} ${p.lastName} has a ${
			clause === "NMC" ? "no-movement" : "no-trade"
		} clause and refuses to waive it for a trade to the ${teamName}.`,
	};
};

export const decideTradeConsent = (
	p: Player,
	toTid: number,
	cache?: ConsentCache,
): Promise<Consent> => {
	if (!hasActiveClause(p)) {
		return Promise.resolve({ ok: true });
	}

	const key = `${p.pid}:${toTid}`;
	const cached = cache?.get(key);
	if (cached) {
		return cached;
	}

	const result = decide(p, toTid);
	cache?.set(key, result);
	return result;
};

export const filterConsenting = async <T extends Player>(
	players: T[],
	toTid: number,
	cache?: ConsentCache,
) => {
	if (!clausesEnabled()) {
		return players;
	}

	const consenting: T[] = [];
	for (const p of players) {
		if ((await decideTradeConsent(p, toTid, cache)).ok) {
			consenting.push(p);
		}
	}
	return consenting;
};
