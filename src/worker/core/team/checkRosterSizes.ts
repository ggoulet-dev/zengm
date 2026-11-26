import { PLAYER, POSITION_COUNTS } from "../../../common/constants.ts";
import { player, freeAgents } from "../index.ts";
import rosterAutoSort from "./rosterAutoSort.ts";
import { idb } from "../../db/index.ts";
import { g, helpers } from "../../util/index.ts";
import type { Player } from "../../../common/types.ts";
import {
	getAiRosterTarget,
	KEY_POSITIONS_NEEDED,
} from "../freeAgents/getBest.ts";
import { getRfaRightsTid } from "../freeAgents/rfa.hockey.ts";
import { farmEnabled, isOnFarm } from "./farm.hockey.ts";
import { manageFarmTeam } from "./manageFarm.hockey.ts";
import {
	getContractDemand,
	getContractSummaryOrThrow,
} from "../contract/index.ts";
import { bySport } from "../../../common/sportFunctions.ts";
import { last, orderBy } from "../../../common/utils.ts";
import { userControlsTeam } from "../../util/userControlsTeam.ts";

const dropPlayers = async (players: Player[], numToDrop: number) => {
	// Automatically drop lowest value players until we reach g.get("maxRosterSize")

	// Only drop player from a position there is an excess of (no dropping your only kicker)
	let counts: typeof POSITION_COUNTS | undefined;
	let countsHealthyKey: Record<string, number> | undefined;
	if (
		bySport({
			baseball: true,
			basketball: false,
			football: true,
			hockey: true,
		})
	) {
		counts = { ...POSITION_COUNTS };
		for (const pos of Object.keys(counts)) {
			counts[pos] = 0;
		}

		if (KEY_POSITIONS_NEEDED) {
			countsHealthyKey = {};
			for (const pos of Object.keys(KEY_POSITIONS_NEEDED)) {
				countsHealthyKey[pos] = 0;
			}
		}

		for (const p of players) {
			const pos = last(p.ratings).pos;

			if (counts[pos] !== undefined) {
				counts[pos] += 1;
			}

			if (
				countsHealthyKey?.[pos] !== undefined &&
				p.injury.gamesRemaining === 0
			) {
				countsHealthyKey[pos] += 1;
			}
		}

		let validPositions = [];
		for (const [pos, count] of Object.entries(counts)) {
			if (count > POSITION_COUNTS[pos]!) {
				validPositions.push(pos);
			}
		}

		// Should be impossible, but just in case, include all players except K/P
		if (validPositions.length === 0) {
			validPositions = Object.keys(POSITION_COUNTS).filter(
				(pos) => pos !== "K" && pos !== "P",
			);
		}
	}

	players.sort((a, b) => a.value - b.value); // Lowest first

	const releasedPIDs = [];
	for (const p of players) {
		if (
			counts &&
			bySport({
				baseball: true,
				basketball: false,
				football: true,
				hockey: true,
			})
		) {
			const pos = last(p.ratings).pos;

			if (countsHealthyKey) {
				// If this is a key position and there is only one healthy player, keep the healthy player
				if (
					countsHealthyKey[pos]! <= (KEY_POSITIONS_NEEDED?.[pos] ?? 1) &&
					p.injury.gamesRemaining === 0
				) {
					continue;
				}
			}

			// Use 1 as fallback limit rather than POSITION_COUNTS[pos], just to be sure it's not some weird league where POSITION_COUNTS don't apply
			if (counts[pos]! <= (KEY_POSITIONS_NEEDED?.[pos] ?? 1)) {
				continue;
			}

			counts[pos]! -= 1;

			if (countsHealthyKey?.[pos] !== undefined) {
				countsHealthyKey[pos] -= 1;
			}
		}

		await player.release(p, false);
		releasedPIDs.push(p.pid);

		if (releasedPIDs.length >= numToDrop) {
			break;
		}
	}

	return releasedPIDs;
};

/**
 * Check roster size limits
 *
 * If any AI team is over the maximum roster size, cut their worst players.
 * If any AI team is under the minimum roster size, sign minimum contract
 * players until the limit is reached. If the user's team is breaking one of
 * these roster size limits, display a warning.
 *
 * @memberOf core.team
 * @return {Promise.?string} Resolves to null if there is no error, or a string with the error message otherwise.
 */
const checkRosterSizes = async (
	userOrOther: "user" | "other",
): Promise<string | undefined> => {
	const minFreeAgents: Player[] = [];
	let userTeamSizeError: string | undefined;

	const releasedPIDs: number[] = [];

	const checkRosterSize = async (tid: number, userTeamAndActive: boolean) => {
		const useFarm = farmEnabled();

		let allPlayers = await idb.cache.players.indexGetAll("playersByTid", tid);

		// With the farm system, min/maxRosterSize apply to the ACTIVE roster only; the whole organization is bounded by maxContracts
		if (useFarm && allPlayers.length > g.get("maxContracts")) {
			if (userTeamAndActive) {
				if (g.get("userTids").length <= 1) {
					userTeamSizeError = "Your organization has ";
				} else {
					userTeamSizeError = `The ${g.get("teamInfoCache")[tid]?.region} ${
						g.get("teamInfoCache")[tid]?.name
					} have `;
				}

				userTeamSizeError += `more than the maximum number of contracts (${g.get(
					"maxContracts",
				)}). You must remove players (by <a href="${helpers.leagueUrl([
					"roster",
				])}">releasing them</a> or through <a href="${helpers.leagueUrl([
					"trade",
				])}">trades</a>) before continuing.`;
			} else {
				// Release worst-value players, from the farm first
				const numToDrop = allPlayers.length - g.get("maxContracts");
				const farmPlayers = allPlayers.filter((p) => isOnFarm(p));
				const releasedFromFarm = await dropPlayers(farmPlayers, numToDrop);
				releasedPIDs.push(...releasedFromFarm);

				const remainingToDrop = numToDrop - releasedFromFarm.length;
				if (remainingToDrop > 0) {
					const activePlayers = allPlayers.filter((p) => !isOnFarm(p));
					const releasedFromActive = await dropPlayers(
						activePlayers,
						remainingToDrop,
					);
					releasedPIDs.push(...releasedFromActive);
				}

				allPlayers = await idb.cache.players.indexGetAll("playersByTid", tid);
			}
		}

		// AI farm management: surplus send-downs, injury call-ups, and quality promotions all happen before the active-roster size checks, so residual violations below are real (no eligible farm moves left)
		if (useFarm && !userTeamAndActive) {
			await manageFarmTeam(tid);
			allPlayers = await idb.cache.players.indexGetAll("playersByTid", tid);
		}

		const players = useFarm
			? allPlayers.filter((p) => !isOnFarm(p))
			: allPlayers;
		let numPlayersOnRoster = players.length;

		if (numPlayersOnRoster > g.get("maxRosterSize")) {
			if (userTeamAndActive) {
				if (g.get("userTids").length <= 1) {
					userTeamSizeError = "Your team has ";
				} else {
					userTeamSizeError = `The ${g.get("teamInfoCache")[tid]?.region} ${
						g.get("teamInfoCache")[tid]?.name
					} have `;
				}

				userTeamSizeError += `more than the maximum number of players (${g.get(
					"maxRosterSize",
				)})${
					useFarm ? " on the active roster" : ""
				}. You must remove players (by ${
					useFarm
						? `<a href="${helpers.leagueUrl([
								"roster",
							])}">sending them down to the minors or releasing them</a>`
						: `<a href="${helpers.leagueUrl([
								"roster",
							])}">releasing them from your roster</a>`
				} or through <a href="${helpers.leagueUrl([
					"trade",
				])}">trades</a>) before continuing.`;
			} else {
				const releasedPIDsTemp = await dropPlayers(
					players,
					numPlayersOnRoster - g.get("maxRosterSize"),
				);
				releasedPIDs.push(...releasedPIDsTemp);
			}
		} else if (numPlayersOnRoster < g.get("minRosterSize")) {
			if (userTeamAndActive) {
				if (g.get("userTids").length <= 1) {
					userTeamSizeError = "Your team has ";
				} else {
					userTeamSizeError = `The ${g.get("teamInfoCache")[tid]?.region} ${
						g.get("teamInfoCache")[tid]?.name
					} have `;
				}

				userTeamSizeError += `less than the minimum number of players (${g.get(
					"minRosterSize",
				)})${useFarm ? " on the active roster" : ""}. You must add players (${
					useFarm
						? `by <a href="${helpers.leagueUrl([
								"roster",
							])}">calling them up from the minors</a>, through `
						: "through "
				}<a href="${helpers.leagueUrl([
					"free_agents",
				])}">free agency</a>, or <a href="${helpers.leagueUrl([
					"trade",
				])}">trades</a>) before continuing.<br><br>Reminder: you can always sign free agents to ${helpers.formatCurrency(
					g.get("minContract") / 1000,
					"M",
					2,
				)}/yr contracts, even if you're over the cap!`;
			} else {
				// Auto-add players. Farm call-ups already happened in manageFarmTeam above, so any remaining shortfall needs free agents.
				while (numPlayersOnRoster < g.get("minRosterSize")) {
					// See also core.phase
					let p = minFreeAgents.shift();

					if (!p) {
						p = await player.genRandomFreeAgent();
					}

					await player.sign(p, tid, getContractDemand(p), g.get("phase"));
					// A min-fill signing must produce an active player, even if the signee somehow carried a stale farm flag
					delete p.farm;
					await idb.cache.players.put(p);
					numPlayersOnRoster += 1;
				}
			}
		} else if (
			__SPORT === "hockey" &&
			!useFarm &&
			!userTeamAndActive &&
			Object.keys(POSITION_COUNTS).length > 0 &&
			numPlayersOnRoster > getAiRosterTarget() + 3
		) {
			// In leagues where maxRosterSize allows far more than a functional roster (like NHL leagues using the 50-contract limit), AI teams accumulate min-contract filler. Trim surplus-position filler back to a functional size.
			const countsByPos: Record<string, number> = {};
			const healthyByKeyPos: Record<string, number> = {};
			for (const p of players) {
				const pos = last(p.ratings).pos;
				countsByPos[pos] = (countsByPos[pos] ?? 0) + 1;
				if (
					KEY_POSITIONS_NEEDED?.[pos] !== undefined &&
					p.injury.gamesRemaining === 0
				) {
					healthyByKeyPos[pos] = (healthyByKeyPos[pos] ?? 0) + 1;
				}
			}

			const droppable = orderBy(
				players.filter(
					(p) => getContractSummaryOrThrow(p).amount <= g.get("minContract"),
				),
				"value",
				"asc",
			);

			let numToDrop = numPlayersOnRoster - getAiRosterTarget();
			for (const p of droppable) {
				if (numToDrop <= 0) {
					break;
				}

				// Only drop from positions with more players than POSITION_COUNTS calls for
				const pos = last(p.ratings).pos;
				if (
					POSITION_COUNTS[pos] === undefined ||
					(countsByPos[pos] ?? 0) <= Math.ceil(POSITION_COUNTS[pos])
				) {
					continue;
				}

				// Like dropPlayers, never release a healthy player at a key position (e.g. goalie) if it would leave too few healthy ones
				const keyNeeded = KEY_POSITIONS_NEEDED?.[pos];
				if (
					keyNeeded !== undefined &&
					p.injury.gamesRemaining === 0 &&
					(healthyByKeyPos[pos] ?? 0) <= keyNeeded
				) {
					continue;
				}

				await player.release(p, false);
				releasedPIDs.push(p.pid);
				countsByPos[pos]! -= 1;
				if (
					KEY_POSITIONS_NEEDED?.[pos] !== undefined &&
					p.injury.gamesRemaining === 0
				) {
					healthyByKeyPos[pos]! -= 1;
				}
				numToDrop -= 1;
			}
		}

		// Auto sort rosters (except player's team)
		// This will sort all AI rosters before every game. Excessive? It could change some times, but usually it won't
		const t = await idb.cache.teams.get(tid);
		if (!userTeamAndActive || (t && t.keepRosterSorted)) {
			await rosterAutoSort(tid);
		}
	};

	const players = await idb.cache.players.indexGetAll(
		"playersByTid",
		PLAYER.FREE_AGENT,
	);

	// List of free agents looking for minimum contracts, sorted by value. This is used to bump teams up to the minimum roster size.
	for (const p of players) {
		// Hockey RFA: tendered RFAs are not available as roster filler, their rights team re-signs them
		if (
			getContractDemand(p).amount === g.get("minContract") &&
			getRfaRightsTid(p) === undefined
		) {
			minFreeAgents.push(p);
		}
	}

	minFreeAgents.sort((a, b) => b.value - a.value); // Make sure teams are all within the roster limits

	const teams = await idb.cache.teams.getAll();
	for (const t of teams) {
		if (t.disabled) {
			continue;
		}

		const userTeamAndActive = userControlsTeam(t.tid);

		if (
			(userTeamAndActive && userOrOther === "user") ||
			(!userTeamAndActive && userOrOther === "other")
		) {
			await checkRosterSize(t.tid, userTeamAndActive);
		}

		if (userTeamSizeError) {
			break;
		}
	}

	if (releasedPIDs.length > 0) {
		await freeAgents.normalizeContractDemands({
			type: "dummyExpiringContracts",
			pids: releasedPIDs,
		});
	}

	return userTeamSizeError;
};

export default checkRosterSizes;
