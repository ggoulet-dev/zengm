import { idb } from "../../db/index.ts";
import { g } from "../../util/index.ts";
import { PHASE } from "../../../common/constants.ts";
import { orderBy } from "../../../common/utils.ts";
import { hasActiveClause } from "../player/clause.hockey.ts";

// Hockey: players with a no-movement clause must be protected
export const getNmcPids = async (tid: number) => {
	const players = await idb.cache.players.indexGetAll("playersByTid", tid);
	return players.filter((p) => hasActiveClause(p, "NMC")).map((p) => p.pid);
};

const autoProtect = async (tid: number): Promise<number[]> => {
	const expansionDraft = g.get("expansionDraft");
	if (
		g.get("phase") !== PHASE.EXPANSION_DRAFT ||
		expansionDraft.phase !== "protection"
	) {
		throw new Error("Invalid expansion draft phase");
	}

	const players = await idb.cache.players.indexGetAll("playersByTid", tid);
	const maxNumCanProtect = Math.max(
		Math.min(
			expansionDraft.numProtectedPlayers,
			players.length - expansionDraft.numPerTeam,
		),

		// Make sure maxNumCanProtect is never negative
		0,
	);
	const nmcPids = players
		.filter((p) => hasActiveClause(p, "NMC"))
		.map((p) => p.pid);
	const pids = orderBy(
		players.filter((p) => !nmcPids.includes(p.pid)),
		"valueFuzz",
		"desc",
	)
		.slice(0, Math.max(0, maxNumCanProtect - nmcPids.length))
		.map((p) => p.pid);
	return [...nmcPids, ...pids];
};

export default autoProtect;
