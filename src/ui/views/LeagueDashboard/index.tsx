import { Fragment, type CSSProperties } from "react";
import useTitleBar from "../../hooks/useTitleBar.tsx";
import { helpers } from "../../util/helpers.ts";
import { PlayoffMatchup } from "../../components/PlayoffMatchup.tsx";
import Leaders from "./Leaders.tsx";
import Standings from "./Standings.tsx";
import StartingLineup from "./StartingLineup.tsx";
import TeamStats from "./TeamStats.tsx";
import type { View } from "../../../common/types.ts";
import Headlines from "./Headlines.tsx";
import { useLocal } from "../../util/local.ts";

const resultChipClass = {
	W: "gm-chip-blue",
	L: "gm-chip-amber",
	T: "gm-chip-muted",
	OTL: "gm-chip-muted",
} as const;

// Falls back to the abbreviation for teams without a logo
const TeamCrest = ({
	abbrev,
	imgURL,
	size,
	style,
}: {
	abbrev: string;
	imgURL: string | undefined;
	size: number;
	style: CSSProperties;
}) => (
	<div
		className="gm-display"
		style={{
			width: size,
			height: size,
			flex: "none",
			borderRadius: "50%",
			display: "grid",
			placeItems: "center",
			overflow: "hidden",
			...style,
		}}
	>
		{imgURL ? (
			<img
				alt={abbrev}
				src={imgURL}
				style={{ width: "72%", height: "72%", objectFit: "contain" }}
			/>
		) : (
			abbrev
		)}
	</div>
);

const formatRecord = ({
	won,
	lost,
	otl,
	tied,
}: {
	won: number;
	lost: number;
	otl: number;
	tied: number;
}) => `${won}-${lost}${otl > 0 ? `-${otl}` : ""}${tied > 0 ? `-${tied}` : ""}`;

const LeagueDashboard = ({
	att,
	cash,
	confOrAllTeams,
	events,
	leagueLeaders,
	lost,
	maxPlayoffSeed,
	maxPlayoffSeedNoPlayIn,
	messages,
	name,
	nextGame,
	numGamesToWinSeries,
	numPlayersOnCourt,
	otl,
	payroll,
	playoffRoundsWon,
	playoffsByConf,
	pointsFormula,
	profit,
	rank,
	recentGames,
	region,
	revenue,
	roundsWonText,
	series,
	seriesTitle,
	showPlayoffSeries,
	starters,
	startersStats,
	teamLeaders,
	teamStats,
	teams,
	teamStatus,
	tied,
	usePts,
	won,
}: View<"leagueDashboard">) => {
	useTitleBar({ title: `${region} ${name} Dashboard` });

	const {
		luxuryPayroll,
		salaryCap,
		salaryCapType,
		season,
		teamInfoCache,
		userTid,
	} = useLocal([
		"luxuryPayroll",
		"salaryCap",
		"salaryCapType",
		"season",
		"teamInfoCache",
		"userTid",
	]);
	const getLogo = (tid: number) =>
		teamInfoCache[tid]?.imgURL ?? teamInfoCache[tid]?.imgURLSmall;

	const userTeam = confOrAllTeams.find((t) => t.tid === userTid);
	const abbrev = userTeam?.seasonAttrs.abbrev ?? "";
	const capSpace = (salaryCap - payroll) / 1000;
	const userRecord = formatRecord({ won, lost, otl, tied });
	const cardStyle = { padding: 20 };

	return (
		<>
			<section
				className="gm-card-dark mb-3"
				style={{
					padding: 24,
					display: "flex",
					flexWrap: "wrap",
					alignItems: "center",
					gap: "24px 40px",
				}}
			>
				<div
					style={{
						display: "flex",
						alignItems: "center",
						gap: 18,
						flex: "1 1 320px",
						minWidth: 0,
					}}
				>
					<TeamCrest
						abbrev={abbrev}
						imgURL={getLogo(userTid)}
						size={76}
						style={{
							background: "#f3f6f9",
							color: "#0e1a2b",
							fontSize: 26,
							boxShadow: "0 0 0 4px var(--gm-accent)",
						}}
					/>
					<div style={{ minWidth: 0 }}>
						<div className="d-flex align-items-center flex-wrap gap-2">
							<h2 className="gm-display mb-0" style={{ fontSize: 32 }}>
								{region} {name}
							</h2>
							{teamStatus ? (
								<span className="gm-chip gm-chip-blue">
									{teamStatus.toUpperCase()}
								</span>
							) : null}
						</div>
						<div style={{ color: "#c9d4e0", marginTop: 4 }}>
							{playoffRoundsWon < 0
								? `${helpers.ordinal(rank)} in ${playoffsByConf !== false ? "conference" : "league"}`
								: roundsWonText}
						</div>
					</div>
				</div>
				<div style={{ display: "flex", flexWrap: "wrap", gap: 28 }}>
					<div>
						<div className="gm-label">Record</div>
						<div className="gm-display" style={{ fontSize: 34 }}>
							{won}-{lost}
							{otl > 0 ? <>-{otl}</> : null}
							{tied > 0 ? <>-{tied}</> : null}
						</div>
					</div>
					{usePts && userTeam ? (
						<div>
							<div className="gm-label">Points</div>
							<div className="gm-display" style={{ fontSize: 34 }}>
								{Math.round(userTeam.seasonAttrs.pts)}
							</div>
						</div>
					) : null}
					{teamStats.slice(0, 3).map((t) => (
						<div key={t.stat}>
							<div className="gm-label">{t.name}</div>
							<div
								className="gm-display"
								style={{ fontSize: 34, fontWeight: 600 }}
							>
								{helpers.roundStat(t.value, t.stat)}
							</div>
						</div>
					))}
					{salaryCapType !== "none" ? (
						<div>
							<div className="gm-label">Cap space</div>
							<div
								className="gm-display"
								style={{ fontSize: 34, fontWeight: 600 }}
							>
								{helpers.formatCurrency(capSpace, "M")}
							</div>
						</div>
					) : null}
				</div>
			</section>

			<div
				className="mb-3"
				style={{
					display: "grid",
					gridTemplateColumns:
						"repeat(auto-fit, minmax(min(100%, 340px), 1fr))",
					gap: 20,
					alignItems: "start",
				}}
			>
				{nextGame ? (
					<section className="gm-card" style={cardStyle}>
						<div className="d-flex justify-content-between align-items-center mb-3">
							<h3 className="gm-label mb-0">Next game</h3>
							<span className="gm-chip gm-chip-muted">
								{nextGame.home ? "HOME" : "AWAY"}
							</span>
						</div>
						<div
							style={{
								display: "grid",
								gridTemplateColumns: "1fr auto 1fr",
								alignItems: "center",
								gap: 12,
								textAlign: "center",
							}}
						>
							{[
								{ label: name, abbrev, tid: userTid, record: userRecord },
								{
									label: nextGame.opp.name,
									tid: nextGame.opp.tid,
									abbrev: nextGame.opp.abbrev,
									record: formatRecord(nextGame.opp),
								},
							].map((side, i) => (
								<Fragment key={side.abbrev}>
									{i === 1 ? (
										<div
											className="gm-display"
											style={{ fontSize: 22, color: "var(--gm-muted)" }}
										>
											{nextGame.home ? "VS" : "@"}
										</div>
									) : null}
									<div style={{ minWidth: 0 }}>
										<TeamCrest
											abbrev={side.abbrev}
											imgURL={getLogo(side.tid)}
											size={56}
											style={
												getLogo(side.tid)
													? {
															margin: "0 auto 6px",
															background: "#f3f6f9",
															boxShadow: "0 0 0 1px var(--gm-line)",
														}
													: {
															margin: "0 auto 6px",
															background: "var(--gm-ink)",
															color: "#fff",
															fontSize: 18,
														}
											}
										/>
										<div className="fw-semibold text-truncate">
											{side.label}
										</div>
										<div className="text-body-secondary small">
											{side.record}
										</div>
									</div>
								</Fragment>
							))}
						</div>
						<div className="mt-3">
							<a href={helpers.leagueUrl(["schedule"])}>» Schedule</a>
						</div>
					</section>
				) : null}

				{recentGames.length > 0 ? (
					<section className="gm-card" style={cardStyle}>
						<h3 className="gm-label mb-3">Last {recentGames.length} games</h3>
						<div className="d-flex flex-wrap gap-2">
							{recentGames.map((game) => (
								<a
									key={game.gid}
									href={helpers.leagueUrl([
										"game_log",
										`${abbrev}_${userTid}`,
										season,
										game.gid,
									])}
									className="d-flex flex-column align-items-center gap-1 text-decoration-none"
									style={{
										minWidth: 72,
										padding: "10px 8px",
										borderRadius: 10,
										background: "var(--gm-ice)",
										color: "var(--gm-text)",
									}}
								>
									<span className={`gm-chip ${resultChipClass[game.result]}`}>
										{game.result}
									</span>
									<span className="gm-display" style={{ fontSize: 20 }}>
										{game.pts}–{game.oppPts}
									</span>
									<span className="small text-body-secondary">
										{game.shootout ? "SO " : game.overtimes > 0 ? "OT " : ""}
										{game.home ? "vs" : "@"} {game.oppAbbrev}
									</span>
								</a>
							))}
						</div>
					</section>
				) : null}

				{showPlayoffSeries && series ? (
					<section className="gm-card" style={cardStyle}>
						<h3 className="gm-label mb-2">{seriesTitle}</h3>
						<PlayoffMatchup
							expandTeamNames
							numGamesToWinSeries={numGamesToWinSeries}
							season={season}
							// @ts-expect-error
							series={series}
							userTid={userTid}
						/>
						<div className="mt-2">
							<a href={helpers.leagueUrl(["playoffs"])}>» Playoffs</a>
						</div>
					</section>
				) : null}

				<section className="gm-card" style={cardStyle}>
					<Leaders leagueLeaders={leagueLeaders} teamLeaders={teamLeaders} />
				</section>

				<section className="gm-card" style={cardStyle}>
					<TeamStats teamStats={teamStats} />
					<h3 className="gm-label mt-3 mb-2">Finances</h3>
					<div>
						Avg Attendance: {helpers.numberWithCommas(Math.round(att))}
						<br />
						Revenue (YTD): {helpers.formatCurrency(revenue, "M")}
						<br />
						Profit (YTD): {helpers.formatCurrency(profit, "M")}
						<br />
						Cash: {helpers.formatCurrency(cash / 1000, "M")}
						<br />
						Payroll: {helpers.formatCurrency(payroll / 1000, "M")}
						<br />
						{salaryCapType === "none" ? (
							<>
								Luxury Tax: {helpers.formatCurrency(luxuryPayroll / 1000, "M")}
							</>
						) : (
							<>Salary Cap: {helpers.formatCurrency(salaryCap / 1000, "M")}</>
						)}
						<br />
						<a href={helpers.leagueUrl(["team_finances"])}>» Team Finances</a>
						<br />
						<a href={helpers.leagueUrl(["league_finances"])}>
							» League Finances
						</a>
					</div>
				</section>

				<section className="gm-card" style={cardStyle}>
					<h3 className="gm-label mb-2">Inbox</h3>
					{messages.length === 0 ? (
						<p className="mb-0">No messages!</p>
					) : (
						<>
							<table className="table table-sm messages-table">
								<tbody>
									{messages.map((m) => (
										<tr key={m.mid} className={m.read ? undefined : "fw-bold"}>
											<td className="year">
												<a href={helpers.leagueUrl(["message", m.mid])}>
													{m.year}
												</a>
											</td>
											<td className="from">
												<a href={helpers.leagueUrl(["message", m.mid])}>
													{m.from}
												</a>
											</td>
										</tr>
									))}
								</tbody>
							</table>
							<a href={helpers.leagueUrl(["inbox"])}>» All Messages</a>
						</>
					)}
				</section>
			</div>

			<div
				className="mb-3"
				style={{
					display: "flex",
					flexWrap: "wrap",
					gap: 20,
					alignItems: "flex-start",
				}}
			>
				<section
					className="gm-card"
					style={{ ...cardStyle, flex: "3 1 420px", overflow: "hidden" }}
				>
					<div style={{ overflowX: "auto" }}>
						<Standings
							confOrAllTeams={confOrAllTeams}
							maxPlayoffSeed={maxPlayoffSeed}
							maxPlayoffSeedNoPlayIn={maxPlayoffSeedNoPlayIn}
							playoffsByConf={playoffsByConf}
							pointsFormula={pointsFormula}
							usePts={usePts}
							userTid={userTid}
						/>
					</div>
				</section>
				<section
					className="gm-card"
					style={{ ...cardStyle, flex: "2 1 340px" }}
				>
					<Headlines
						events={events}
						season={season}
						teams={teams}
						userTid={userTid}
					/>
				</section>
			</div>

			<StartingLineup
				numPlayersOnCourt={numPlayersOnCourt}
				starters={starters}
				startersStats={startersStats}
			/>
		</>
	);
};

export default LeagueDashboard;
