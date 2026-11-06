import { DataTable } from "../components/DataTable/index.tsx";
import { dropdownOptions } from "../hooks/useDropdownOptions.tsx";
import { MoreLinks } from "../components/MoreLinks.tsx";
import useTitleBar from "../hooks/useTitleBar.tsx";
import { helpers } from "../util/helpers.ts";
import { getCols } from "../../common/getCols.ts";
import type { View } from "../../common/types.ts";
import { bySport } from "../../common/sportFunctions.ts";
import { wrappedAgeAtDeath } from "../components/AgeAtDeath.tsx";
import { wrappedPlayerNameLabels } from "../components/PlayerNameLabels.tsx";
import { expandFieldingStats } from "../util/expandFieldingStats.baseball.ts";
import type { DataTableRow } from "../components/DataTable/index.tsx";
import type { FooterRow } from "../components/DataTable/Footer.tsx";
import { PlusMinus } from "../components/PlusMinus.tsx";
import { useLocal } from "../util/local.ts";

export const formatStatGameHigh = (
	ps: any,
	stat: string,
	statType?: string,
) => {
	if (__SPORT === "baseball") {
		// Catcher-only fielding stats
		if (
			ps.pos !== "C" &&
			(stat === "pb" || stat === "sbF" || stat === "csF" || stat === "csp")
		) {
			return null;
		}
	}

	if (stat.endsWith("Max")) {
		if (!Array.isArray(ps[stat])) {
			return null;
		}

		// Can be [max, gid] or (for career stats) [max, gid, abbrev, tid, season]
		const row = ps[stat] as unknown as
			| [number, number]
			| [number, number, string, number, number];

		const abbrev = row.length > 3 ? row[2] : ps.abbrev;
		const tid = row.length > 3 ? row[3] : ps.tid;
		const season = row.length > 3 ? row[4] : ps.season;

		return (
			<a
				href={helpers.leagueUrl([
					"game_log",
					`${abbrev}_${tid}`,
					season,
					row[1],
				])}
			>
				{helpers.roundStat(row[0], stat, statType === "totals")}
			</a>
		);
	}

	if (__SPORT === "basketball" && (stat === "pm100" || stat === "onOff100")) {
		return <PlusMinus>{ps[stat]}</PlusMinus>;
	}

	return helpers.roundStat(ps[stat], stat, statType === "totals");
};

// Rate/average stats, where summing the column across all players makes no sense. Stats matching the patterns in summableStat (percentages, per-X rates, game highs, longest plays) are excluded automatically and don't need to be listed here.
const NON_SUMMABLE_STATS = bySport<string[]>({
	baseball: [
		"ba",
		"obp",
		"slg",
		"ops",
		"winp",
		"era",
		"ip",
		"inn",
		"fip",
		"whip",
		"h9",
		"hr9",
		"bb9",
		"so9",
		"pc9",
		"sow",
		"fldp",
		"rf9",
		"rfg",
		"csp",
		"babip",
		"iso",
	],
	basketball: ["fgp", "tpp", "2pp", "efg", "ftp"],
	football: ["qbRat", "pbwr", "rbwr"],
	hockey: ["foPct", "sPct", "svPct", "ppPct", "gaa", "amin"],
});

const summableStat = (stat: string) =>
	!stat.endsWith("Max") &&
	!stat.endsWith("60") &&
	!stat.endsWith("Lng") &&
	!stat.includes("Pct") &&
	!stat.includes("Per") &&
	!NON_SUMMABLE_STATS.includes(stat);

const PlayerStats = ({
	players,
	playoffs,
	season,
	statType,
	stats,
	superCols,
	team,
}: View<"playerStats">) => {
	useTitleBar({
		title: "Player Stats",
		jumpTo: true,
		jumpToSeason: season,
		dropdown: {
			fields: [
				{
					key: "team",
					options: {
						type: "teams",
						all: true,
						remainingPlayoffTeams: true,
						watch: true,
					},
					value: team,
				},
				{
					key: "season",
					options: { type: "seasons", career: true, all: true },
					value: season,
				},
				{
					key: "statType",
					options: dropdownOptions.statTypesAdv,
					value: statType,
				},
				{
					key: "playoffs",
					options: dropdownOptions.playoffsCombined,
					value: playoffs,
				},
			],
			view: "playerStats",
		},
	});
	const { userTid } = useLocal(["userTid"]);

	const cols = getCols([
		"#",
		"Name",
		"Pos",
		"Age",
		"Team",
		...(season === "all" ? ["Season"] : []),
		...stats.map((stat) =>
			stat === "pos"
				? "Pos"
				: `stat:${stat.endsWith("Max") ? stat.replace("Max", "") : stat}`,
		),
	]);

	if (statType === "shotLocations") {
		cols.at(-7)!.title = "M";
		cols.at(-6)!.title = "A";
		cols.at(-5)!.title = "%";
	}

	let sortCol = cols.length - 1;
	if (__SPORT === "football") {
		if (statType === "passing") {
			sortCol = 10;
		} else if (statType === "rushing") {
			sortCol = cols.length - 3;
		} else if (statType === "defense") {
			sortCol = 17;
		} else if (statType === "kicking") {
			sortCol = cols.length - 11;
		} else if (statType === "returns") {
			sortCol = 13;
		}
	}

	const playersExpanded =
		__SPORT === "baseball" && statType === "fielding"
			? expandFieldingStats({
					rows: players,
					stats,
					statsProperty: "stats",
				})
			: players;

	const rows: DataTableRow<"player">[] = playersExpanded.map((p) => {
		// HACKS to show right stats, info
		let actualAbbrev;
		let actualTid;
		if (season === "career") {
			actualAbbrev = p.abbrev;
			actualTid = p.tid;
		} else {
			actualAbbrev = p.stats.abbrev;
			actualTid = p.stats.tid;
		}
		const statsRow = stats.map((stat) =>
			formatStatGameHigh(p.stats, stat, statType),
		);

		let key;
		if (__SPORT === "baseball" && statType === "fielding") {
			// pos is added by expandFieldingStats
			const pos = "pos" in p.stats ? p.stats.pos : undefined;
			key = `${p.pid}-${p.stats.season}-${pos}`;
		} else if (season === "all") {
			key = `${p.pid}-${p.stats.season}`;
		} else {
			key = p.pid;
		}

		const numericSeason = season === "career" ? undefined : p.stats.season;

		return {
			key,
			metadata: {
				type: "player",
				pid: p.pid,
				season: season === "all" ? p.stats.season : season,
				playoffs,
			},
			data: [
				null,
				wrappedPlayerNameLabels({
					pid: p.pid,
					injury: p.injury,
					season: numericSeason,
					skills: p.skills,
					jerseyNumber: p.stats.jerseyNumber,
					defaultWatch: p.watch,
					firstName: p.firstName,
					firstNameShort: p.firstNameShort,
					lastName: p.lastName,
					awards: p.awards,
					awardsSeason: numericSeason,
				}),
				p.pos,

				// Only show age at death for career totals, otherwise just use current age
				season === "career"
					? wrappedAgeAtDeath(p.age, p.ageAtDeath)
					: p.stats.season - p.born.year,

				<a
					href={helpers.leagueUrl([
						"roster",
						`${actualAbbrev}_${actualTid}`,
						season === "career" ? undefined : p.stats.season,
					])}
				>
					{actualAbbrev}
				</a>,

				...(season === "all" ? [p.stats.season] : []),

				...statsRow,
			],
			classNames: {
				"table-danger": p.hof,
				"table-info": actualTid === userTid,
			},
		};
	});

	// In basketball, only the "totals" stat type contains stats that can be summed across all players
	let footer: FooterRow | undefined;
	if (
		playersExpanded.length > 0 &&
		(__SPORT !== "basketball" || statType === "totals")
	) {
		const statSums = stats.map((stat) => {
			if (!summableStat(stat)) {
				return null;
			}

			let sum = 0;
			let numValues = 0;
			for (const p of playersExpanded) {
				const value = (p.stats as Record<string, unknown>)[stat];
				if (typeof value === "number" && !Number.isNaN(value)) {
					sum += value;
					numValues += 1;
				}
			}

			if (numValues === 0) {
				return null;
			}

			return helpers.roundStat(sum, stat, true);
		});

		if (statSums.some((value) => value !== null)) {
			footer = {
				data: [
					"Total",
					null,
					null,
					null,
					...(season === "all" ? [null] : []),
					...statSums,
				],
			};
		}
	}

	return (
		<>
			<MoreLinks
				type="playerStats"
				page="player_stats"
				season={typeof season === "number" ? season : undefined}
				statType={statType}
				keepSelfLink
			/>

			<p>
				Players on your team are{" "}
				<span className="text-info">highlighted in blue</span>. Players in the
				Hall of Fame are <span className="text-danger">highlighted in red</span>
				.
			</p>

			<DataTable
				cols={cols}
				defaultSort={[sortCol, "desc"]}
				defaultStickyCols={window.mobile ? 0 : 2}
				footer={footer}
				name={`PlayerStats${statType}`}
				rankCol={0}
				rows={rows}
				superCols={superCols}
				pagination
			/>
		</>
	);
};

export default PlayerStats;
