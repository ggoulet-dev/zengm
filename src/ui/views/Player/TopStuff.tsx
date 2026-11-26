import { Fragment, useState } from "react";
import type { ReactNode } from "react";
import { WatchBlock } from "../../components/WatchBlock.tsx";
import { ContractAmount } from "../../components/contract.tsx";
import { helpers } from "../../util/helpers.ts";
import { toWorker } from "../../util/toWorker.ts";
import type {
	GameAttributesLeague,
	MoodTrait,
	Phase,
	Player,
	PlayerStatAttr,
	View,
} from "../../../common/types.ts";
import { MOOD_TRAITS, PHASE, PLAYER } from "../../../common/constants.ts";
import clsx from "clsx";
import { AwardsSummary } from "./AwardsSummary.tsx";
import { getRatingsSeasons, RatingsOverview } from "./RatingsOverview.tsx";
import Note from "./Note.tsx";
import { ButtonGroup, Dropdown, DropdownButton } from "react-bootstrap";
import { CountryFlag } from "../../components/CountryFlag.tsx";
import { InjuryIcon } from "../../components/InjuryIcon.tsx";
import { SkillsBlock } from "../../components/SkillsBlock.tsx";
import { ClauseBadge } from "../../components/contract.tsx";
import { Mood } from "../../components/Mood.tsx";
import { PlayerPicture } from "../../components/PlayerPicture.tsx";
import { JerseyNumber } from "../../components/JerseyNumber.tsx";
import { Height } from "../../components/Height.tsx";
import { Weight } from "../../components/Weight.tsx";
import { confirm } from "../../util/confirm.tsx";
import { realtimeUpdate } from "../../util/realtimeUpdate.ts";
import { getCols } from "../../../common/getCols.ts";
import { last, range } from "../../../common/utils.ts";
import { bySport } from "../../../common/sportFunctions.ts";
import {
	NegotiationModal,
	useNegotiationModal,
} from "../../components/NegotiationModal.tsx";
import { useLocal } from "../../util/local.ts";
import { RatingWithChange } from "../../components/RatingWithChange.tsx";

const BAND_LINK = { color: "#9DBCF0" };
const BAND_CHIP = { background: "#1C2C42", color: "#C9D4E0" };
const BAND_BUTTON = {
	border: "1px solid #3A4C66",
	background: "transparent",
	color: "#fff",
};

const CLAUSE_TEXT = {
	NTC: "No-trade clause. The player must consent to a trade, depending on the destination.",
	MNTC: "Modified no-trade clause. Can't be traded to the teams on the player's list.",
	NMC: "No-movement clause. The player must consent to a trade, can't be sent to the farm, and is protected in an expansion draft.",
};

const Ring = ({
	change,
	color,
	label,
	value,
}: {
	change: number;
	color: string;
	label: string;
	value: number;
}) => {
	const pct = Math.min(100, Math.max(0, value));
	return (
		<div
			className="flex-shrink-0 d-grid"
			style={{
				width: 108,
				height: 108,
				borderRadius: "50%",
				background: `conic-gradient(${color} 0 ${pct}%, #23344C ${pct}% 100%)`,
				placeItems: "center",
			}}
		>
			<div
				className="d-grid text-center"
				style={{
					width: 90,
					height: 90,
					borderRadius: "50%",
					background: "#0e1a2b",
					placeItems: "center",
				}}
			>
				<div>
					<div className="gm-display" style={{ fontSize: 38, lineHeight: 1 }}>
						{value}
					</div>
					<div className="gm-label">{label}</div>
					{change !== 0 ? (
						<div style={{ fontSize: 11 }}>
							<RatingWithChange change={change} />
						</div>
					) : null}
				</div>
			</div>
		</div>
	);
};

const Relatives = ({
	gender,
	pid,
	relatives,
}: {
	gender: GameAttributesLeague["gender"];
	pid: number;
	relatives: Player["relatives"];
}) => {
	const [showAll, setShowAll] = useState(false);

	if (relatives.length === 0) {
		return null;
	}

	const numToShow = showAll || relatives.length <= 3 ? relatives.length : 2;
	const numToHide = relatives.length - numToShow;

	return (
		<>
			{relatives.slice(0, numToShow).map((rel) => {
				return (
					<Fragment key={rel.pid}>
						{helpers.getRelativeType(gender, rel.type)}:{" "}
						<a style={BAND_LINK} href={helpers.leagueUrl(["player", rel.pid])}>
							{rel.name}
						</a>
						<br />
					</Fragment>
				);
			})}
			{numToHide > 0 ? (
				<>
					<button
						className="btn btn-link p-0 m-0 border-0 align-baseline"
						style={BAND_LINK}
						onClick={() => {
							setShowAll(true);
						}}
					>
						...show {numToHide} more relatives
					</button>
					<br />
				</>
			) : null}
			<a
				style={BAND_LINK}
				href={helpers.leagueUrl(["frivolities", "relatives", pid])}
			>
				(Family details)
			</a>
		</>
	);
};

const StatsSummary = ({
	name,
	onlyShowIf,
	p,
	phase,
	position,
	currentSeason,
	season,
	stats,
}: {
	name: string;
	onlyShowIf?: string[];
	p: View<"player">["player"];
	phase: Phase;
	position: string;
	currentSeason: number;
	season?: number;
	stats: PlayerStatAttr[];
}) => {
	if (onlyShowIf !== undefined) {
		if (!onlyShowIf.includes(position)) {
			return null;
		}
	}

	let ps: (typeof p)["stats"][number] | undefined;
	if (season !== undefined) {
		// Specific season was requested
		const playerStats = p.stats.filter(
			(ps) => !ps.playoffs && ps.season === season,
		);
		ps = playerStats.at(-1);
	}

	if (!ps) {
		if (p.tid === PLAYER.RETIRED) {
			// Find best season for retired player
			let maxValue = -Infinity;
			for (const row of p.stats) {
				if (row.playoffs) {
					continue;
				}

				const value = bySport({
					baseball: row.war,
					basketball: row.ws,
					football: row.av,
					hockey: row.ps,
				})!;
				if (value > maxValue) {
					ps = row;
					maxValue = value;
				}
			}
		} else {
			// Find current season for active player
			const playerStats = p.stats.filter(
				(ps) =>
					!ps.playoffs &&
					(ps.season === currentSeason ||
						(ps.season === currentSeason - 1 && phase === PHASE.PRESEASON)),
			);
			ps = playerStats.at(-1);
		}
	}

	const cols = getCols(["Summary", ...stats.map((stat) => `stat:${stat}`)]);

	if (name === "Shot Locations") {
		cols.at(-3)!.title = "M";
		cols.at(-2)!.title = "A";
		cols.at(-1)!.title = "%";
	}

	const separatorAfter = bySport({
		baseball: onlyShowIf?.includes("SP") ? [0, 4, 7] : [0, 5, 8],
		basketball: [0, 5, 9],
		football: [0, 2],
		hockey: onlyShowIf?.includes("G") ? [0, 3] : [0, 5],
	});

	const showPeakSeason = p.tid === PLAYER.RETIRED && season === undefined;

	return (
		<div className="player-stats-summary small-scrollbar">
			<table className="table table-sm table-borderless border-top-0 table-nonfluid text-center mb-0">
				<thead>
					<tr>
						{cols.map((col, i) => {
							return (
								<th
									key={i}
									title={col.desc}
									className={clsx("gm-label", {
										"table-separator-right": separatorAfter.includes(i),
										"table-separator-left": separatorAfter.includes(i - 1),
										"text-start": i === 0,
									})}
								>
									{col.title}
								</th>
							);
						})}
					</tr>
				</thead>
				{ps ? (
					<tbody>
						<tr>
							<th
								className="table-separator-right text-start"
								title={showPeakSeason ? String(ps.season) : undefined}
							>
								{showPeakSeason ? "Peak" : ps.season}
							</th>
							{stats.map((stat, i) => {
								return (
									<td
										key={stat}
										className={clsx({
											"table-separator-right": separatorAfter.includes(i + 1),
											"table-separator-left": separatorAfter.includes(i),
										})}
									>
										{helpers.roundStat(ps[stat], stat)}
									</td>
								);
							})}
						</tr>
					</tbody>
				) : null}

				<tfoot>
					<tr className="fw-bold">
						<th className="table-separator-right text-start">Career</th>
						{stats.map((stat, i) => {
							return (
								<td
									key={stat}
									className={clsx({
										"table-separator-right": separatorAfter.includes(i + 1),
										"table-separator-left": separatorAfter.includes(i),
									})}
								>
									{helpers.roundStat(p.careerStats[stat], stat)}
								</td>
							);
						})}
					</tr>
				</tfoot>
			</table>
		</div>
	);
};

const ComparePlayerButton = ({
	pid,
	randomDebutsForeverPids,
	season,
}: {
	pid: number;
	randomDebutsForeverPids: number[] | undefined;
	season: number | "career";
}) => {
	const normalCompareUrl = helpers.leagueUrl([
		"compare_players",
		`${pid}-${season}-r`,
	]);

	if (randomDebutsForeverPids) {
		return (
			<DropdownButton
				as={ButtonGroup}
				variant="light-bordered"
				title="Compare player"
			>
				<Dropdown.Item href={normalCompareUrl}>Alone</Dropdown.Item>
				<Dropdown.Item
					href={helpers.leagueUrl([
						"compare_players",
						randomDebutsForeverPids.map((pid) => `${pid}-career-r`).join(","),
					])}
				>
					With random debuts forever versions
				</Dropdown.Item>
			</DropdownButton>
		);
	}

	return (
		<a className="btn" style={BAND_BUTTON} href={normalCompareUrl}>
			Compare player
		</a>
	);
};

const TopStuff = ({
	bestPos,
	currentSeason,
	jerseyNumberInfos,
	player,
	randomDebutsForeverPids,
	retired,
	season,
	showRatings,
	statSummary,
	teamColors,
	teamJersey,
	teamName,
	teamURL,
	willingToSign,
}: Pick<
	View<"player">,
	| "bestPos"
	| "jerseyNumberInfos"
	| "player"
	| "randomDebutsForeverPids"
	| "retired"
	| "statSummary"
	| "teamColors"
	| "teamJersey"
	| "teamName"
	| "teamURL"
	| "willingToSign"
> & {
	currentSeason: number;
	season?: number;
	showRatings: boolean;
}) => {
	const { gender, godMode, phase, spectator, userTid } = useLocal([
		"gender",
		"godMode",
		"phase",
		"spectator",
		"userTid",
	]);

	const freeAgent = player.tid === PLAYER.FREE_AGENT;
	const injured = player.injury.gamesRemaining > 0;
	const showContract =
		player.tid !== PLAYER.UNDRAFTED &&
		player.tid !== PLAYER.UNDRAFTED_FANTASY_TEMP &&
		player.tid !== PLAYER.RETIRED;
	const showTradeFor = player.tid !== userTid && player.tid >= 0;
	const showTradingBlock = player.tid === userTid;

	let draftInfo: ReactNode = null;
	if (player.draft.round > 0) {
		draftInfo = (
			<span>
				Drafted{" "}
				<a
					style={BAND_LINK}
					href={helpers.leagueUrl(["draft_history", player.draft.year])}
				>
					{player.draft.year}
				</a>{" "}
				· R{player.draft.round} #{player.draft.pick} by{" "}
				<a
					style={BAND_LINK}
					href={helpers.leagueUrl([
						"draft_team_history",
						`${player.draftAbbrev}_${player.draft.tid}`,
					])}
				>
					{player.draftAbbrev}
				</a>
			</span>
		);
	} else {
		draftInfo = (
			<span>
				Undrafted{" "}
				<a
					style={BAND_LINK}
					href={helpers.leagueUrl(["draft_history", player.draft.year])}
				>
					{player.draft.year}
				</a>
			</span>
		);
	}

	const showContractCard = season !== undefined || showContract;
	let contractAmount: number | undefined;
	let contractExp: number | undefined;
	if (showContractCard) {
		if (season === undefined || season === currentSeason) {
			contractAmount = player.contract.amount;
			contractExp = player.contract.exp;
		} else {
			contractAmount = player.salaries.findLast(
				(row) => row.season === season,
			)?.amount;
		}
	}

	let statusInfo: ReactNode = null;
	if (retired && season === undefined) {
		statusInfo = (
			<div className="d-flex align-items-center">
				<WatchBlock
					className="ms-0"
					pid={player.pid}
					defaultWatch={player.watch}
				/>
			</div>
		);
	} else {
		let skills;
		if (season !== undefined) {
			skills = player.ratings.find((row) => row.season === season)?.skills;
		}
		if (!skills) {
			skills = last(player.ratings).skills;
		}

		statusInfo = (
			<div className="d-flex align-items-center">
				{injured ? (
					<InjuryIcon className="ms-0" injury={player.injury} />
				) : null}
				<SkillsBlock
					className={injured ? undefined : "skills-alone"}
					skills={skills}
				/>
				<WatchBlock
					className="ms-2"
					pid={player.pid}
					defaultWatch={player.watch}
				/>
			</div>
		);
	}

	const showMood =
		!(retired && season === undefined) &&
		(player.tid === PLAYER.FREE_AGENT ||
			player.tid === PLAYER.UNDRAFTED ||
			player.tid >= PLAYER.FREE_AGENT);
	const moodDefaultType =
		player.tid === PLAYER.FREE_AGENT || player.tid === PLAYER.UNDRAFTED
			? "user"
			: "current";
	const moodInfo =
		moodDefaultType === "current" && player.mood?.current
			? player.mood.current
			: player.mood?.user;

	const height = <Height inches={player.hgt} />;

	const weight = <Weight pounds={player.weight} />;

	const college =
		player.college && player.college !== "" ? player.college : "None";

	const negotiationModal = useNegotiationModal();

	const buttonsAvailableOutsideGodMode = (
		<>
			{!spectator && (showTradeFor || showTradingBlock) ? (
				<button
					className="btn gm-btn-accent"
					disabled={player.untradable}
					onClick={() => {
						if (showTradeFor) {
							toWorker("actions", "tradeFor", { pid: player.pid });
						} else {
							toWorker("actions", "addToTradingBlock", { pids: [player.pid] });
						}
					}}
					title={player.untradableMsg}
				>
					{showTradeFor ? "Trade for" : "Add to trading block"}
				</button>
			) : null}
			{!spectator && freeAgent ? (
				<button
					className="btn gm-btn-accent"
					disabled={!willingToSign}
					onClick={async () => {
						await negotiationModal.negotiate(player.pid);
					}}
					title={
						willingToSign
							? undefined
							: `${player.name} refuses to negotiate with you`
					}
				>
					Negotiate contract
				</button>
			) : null}
			<ComparePlayerButton
				pid={player.pid}
				randomDebutsForeverPids={randomDebutsForeverPids}
				season={retired ? "career" : last(player.ratings).season}
			/>
		</>
	);

	const showRatingsOverview = (!retired || season !== undefined) && showRatings;
	const ratingsSeasons = showRatingsOverview
		? getRatingsSeasons(player.ratings, season)
		: undefined;

	const infoItems = [
		<span key="size">
			{height} · {weight}
			{player.srID && !player.srID.startsWith("dp_") ? (
				<>
					{" "}
					·{" "}
					<a
						style={BAND_LINK}
						href={`https://www.basketball-reference.com/players/${player.srID[0]}/${player.srID}.html`}
					>
						BBRef
					</a>
				</>
			) : null}
		</span>,
		player.ageAtDeath === null || season !== undefined ? (
			<span key="age">Age {player.age}</span>
		) : (
			<span key="age">
				Died {player.diedYear} ({player.ageAtDeath} years old)
			</span>
		),
		<span key="born">
			Born {player.born.year} ·{" "}
			<a
				style={BAND_LINK}
				href={helpers.leagueUrl([
					"frivolities",
					"most",
					"country",
					window.encodeURIComponent(helpers.getCountry(player.born.loc)),
				])}
			>
				{player.born.loc}
				<CountryFlag className="ms-1" country={player.born.loc} />
			</a>
		</span>,
		<span key="draft">{draftInfo}</span>,
		__SPORT === "hockey" && college === "None" ? null : (
			<span key="college">
				College{" "}
				<a
					style={BAND_LINK}
					href={helpers.leagueUrl([
						"frivolities",
						"most",
						"college",
						window.encodeURIComponent(college),
					])}
				>
					{college}
				</a>
			</span>
		),
		<span key="exp">
			Experience{" "}
			{player.experience === 0
				? "none"
				: `${player.experience} year${player.experience > 1 ? "s" : ""}`}
		</span>,
	];

	const contractYears =
		contractExp !== undefined
			? Math.min(8, Math.max(1, contractExp - currentSeason + 1))
			: 0;
	const contractSegments = range(contractYears).map(
		(i) => (contractExp as number) - contractYears + 1 + i,
	);

	return (
		<div className="mb-3">
			<section className="gm-card-dark position-relative overflow-hidden p-3 p-md-4 mb-3">
				{player.jerseyNumber ? (
					<div
						className="gm-display position-absolute"
						aria-hidden="true"
						style={{
							right: -10,
							top: -40,
							fontSize: 260,
							lineHeight: 1,
							color: "#13233a",
							pointerEvents: "none",
						}}
					>
						{player.jerseyNumber}
					</div>
				) : null}
				<div className="position-relative d-flex flex-wrap align-items-center gap-4">
					{player.imgURL || player.face ? (
						<div
							className="flex-shrink-0 overflow-hidden"
							style={{
								width: 96,
								height: 144,
								borderRadius: 12,
								background: "var(--gm-ice)",
							}}
						>
							<PlayerPicture
								face={player.face}
								imgURL={player.imgURL}
								colors={teamColors}
								jersey={teamJersey}
							/>
						</div>
					) : null}
					<div
						className="d-flex flex-column gap-2"
						style={{ flex: "1 1 320px", minWidth: 0 }}
					>
						<div className="d-flex flex-wrap align-items-center gap-2">
							<span className="gm-chip gm-chip-accent">{bestPos}</span>
							{player.jerseyNumber ? (
								<a
									className="gm-chip text-decoration-none"
									style={BAND_CHIP}
									href={helpers.leagueUrl([
										"frivolities",
										"most",
										"jersey_number",
										player.jerseyNumber,
									])}
								>
									#{player.jerseyNumber}
								</a>
							) : null}
							<span className="gm-chip" style={BAND_CHIP}>
								{teamURL ? (
									<a
										className="text-decoration-none"
										style={{ color: "inherit" }}
										href={teamURL}
									>
										{teamName}
									</a>
								) : (
									teamName
								)}
							</span>
							{player.farm ? (
								<span
									className="gm-chip"
									style={BAND_CHIP}
									title="Assigned to the minor-league (farm) roster"
								>
									AHL
								</span>
							) : null}
							<span className="d-inline-flex">
								<ClauseBadge contract={player.contract} />
							</span>
						</div>
						<h2
							className="gm-display m-0"
							style={{
								fontSize: "clamp(40px, 9vw, 64px)",
								lineHeight: 0.95,
							}}
						>
							{player.name}
						</h2>
						<div
							className="d-flex flex-wrap small"
							style={{ gap: "6px 18px", color: "#C9D4E0" }}
						>
							{infoItems}
						</div>
						{player.relatives.length > 0 ? (
							<div className="small" style={{ color: "#C9D4E0" }}>
								<Relatives
									gender={gender}
									pid={player.pid}
									relatives={player.relatives}
								/>
							</div>
						) : null}
						{statusInfo}
						<div className="d-flex flex-wrap gap-2 mt-2">
							<a
								href={helpers.leagueUrl(["customize_player", player.pid])}
								className={clsx("btn", godMode && "btn-outline-god-mode")}
								style={godMode ? undefined : BAND_BUTTON}
							>
								Edit
							</a>
							{godMode ? (
								<button
									className="btn btn-outline-god-mode"
									onClick={async () => {
										const proceed = await confirm(
											`Are you sure you want to delete ${player.name}?`,
											{
												okText: "Delete player",
											},
										);
										if (proceed) {
											await toWorker("main", "removePlayers", [player.pid]);

											realtimeUpdate([], helpers.leagueUrl([]));
										}
									}}
								>
									Delete
								</button>
							) : null}
							{godMode ? (
								<a
									href={helpers.leagueUrl([
										"customize_player",
										player.pid,
										"clone",
									])}
									className="btn btn-outline-god-mode"
								>
									Clone
								</a>
							) : null}
							{godMode && injured ? (
								<button
									className="btn btn-outline-god-mode"
									onClick={async () => {
										await toWorker("main", "clearInjuries", [player.pid]);
									}}
								>
									Heal injury
								</button>
							) : null}
							{buttonsAvailableOutsideGodMode}
						</div>
					</div>
					{ratingsSeasons ? (
						<div className="d-flex gap-3 flex-shrink-0">
							<Ring
								change={
									ratingsSeasons.currentSeason.ovr -
									ratingsSeasons.lastSeason.ovr
								}
								color="#5B8FE8"
								label="Overall"
								value={ratingsSeasons.currentSeason.ovr}
							/>
							<Ring
								change={
									ratingsSeasons.currentSeason.pot -
									ratingsSeasons.lastSeason.pot
								}
								color="#9DBCF0"
								label="Potential"
								value={ratingsSeasons.currentSeason.pot}
							/>
						</div>
					) : null}
				</div>
			</section>

			{player.careerStats.gp! > 0 ? (
				<section className="gm-card p-3 mb-3">
					{statSummary.map(({ name, onlyShowIf, stats }) => (
						<StatsSummary
							key={name}
							name={name}
							onlyShowIf={onlyShowIf}
							position={last(player.ratings).pos}
							phase={phase}
							currentSeason={currentSeason}
							season={season}
							stats={stats}
							p={player}
						/>
					))}
				</section>
			) : null}

			<div className="row g-3 align-items-start">
				{showRatingsOverview || jerseyNumberInfos.length > 0 ? (
					<div className="col-lg-8">
						<section className="gm-card p-3">
							<h2 className="gm-display fs-4 mb-3">Ratings</h2>
							{showRatingsOverview ? (
								<RatingsOverview ratings={player.ratings} season={season} />
							) : null}
							{jerseyNumberInfos.length > 0 ? (
								<div
									className={clsx("d-flex flex-wrap", {
										"mt-3": showRatingsOverview,
									})}
									style={{
										gap: "0.5em",
									}}
								>
									{jerseyNumberInfos.map((info, i) => {
										let onClick;
										let extraText;
										const t = info.t;
										if (t && (t.tid === userTid || godMode)) {
											const isCurrentTeamAndNumber =
												info.end >= currentSeason && t.tid === player.tid;

											// Don't allow retiring current number, cause it behaves weirdly
											if (!isCurrentTeamAndNumber) {
												onClick = async () => {
													if (info.retiredIndex >= 0) {
														await toWorker(
															"main",
															"retiredJerseyNumberDelete",
															{
																tid: t.tid,
																i: info.retiredIndex,
															},
														);
													} else {
														await toWorker(
															"main",
															"retiredJerseyNumberUpsert",
															{
																tid: t.tid,
																info: {
																	number: info.number,
																	seasonRetired: currentSeason,
																	seasonTeamInfo: info.end,
																	pid: player.pid,
																	text: "",
																},
															},
														);
													}
												};
												extraText = `click to ${
													info.retiredIndex >= 0 ? "unretire" : "retire"
												} jersey`;
											}
										}
										return (
											<JerseyNumber
												key={i}
												onClick={onClick}
												extraText={extraText}
												retired={info.retiredIndex >= 0}
												{...info}
											/>
										);
									})}
								</div>
							) : null}
						</section>
					</div>
				) : null}
				<div className="col-lg d-flex flex-column gap-3">
					{showContractCard ? (
						<section className="gm-card p-3">
							<h2 className="gm-display fs-4 mb-2">
								{freeAgent ? "Asking for" : "Contract"}
							</h2>
							<div className="d-flex align-items-baseline gap-2">
								<span className="gm-display" style={{ fontSize: 40 }}>
									{season === undefined || season === currentSeason ? (
										<ContractAmount p={player} />
									) : contractAmount !== undefined ? (
										helpers.formatCurrency(contractAmount, "M")
									) : (
										"???"
									)}
								</span>
								<span className="text-body-secondary">
									per year
									{contractExp !== undefined
										? ` · through ${contractExp}`
										: null}
								</span>
							</div>
							{contractSegments.length > 0 ? (
								<>
									<div
										className="d-grid mt-2"
										style={{
											gridTemplateColumns: `repeat(${contractSegments.length}, minmax(0, 1fr))`,
											gap: 4,
										}}
									>
										{contractSegments.map((year) => (
											<div
												key={year}
												style={{
													height: 8,
													borderRadius: 4,
													background: "var(--gm-blue)",
												}}
											/>
										))}
									</div>
									<div className="d-flex justify-content-between small text-body-secondary mt-1">
										{contractSegments.map((year) => (
											<span key={year}>{year}</span>
										))}
									</div>
								</>
							) : null}
							{player.contract.clause !== undefined ? (
								<div
									className="small mt-3 pt-2"
									style={{ borderTop: "1px solid var(--gm-line-soft)" }}
								>
									{CLAUSE_TEXT[player.contract.clause]}
									{!(player.contract as { clauseActive?: boolean }).clauseActive
										? " Activates at 27 or 7 accrued seasons."
										: null}
								</div>
							) : null}
						</section>
					) : null}
					{showMood && moodInfo ? (
						<section className="gm-card p-3">
							<h2 className="gm-display fs-4 mb-2">Mood</h2>
							<div className="d-flex flex-wrap align-items-center gap-2">
								<Mood defaultType={moodDefaultType} p={player} />
								{moodInfo.traits.map((trait: MoodTrait) => (
									<span key={trait} className="gm-chip gm-chip-blue-soft">
										{MOOD_TRAITS[trait]}
									</span>
								))}
							</div>
						</section>
					) : null}
				</div>
			</div>

			<AwardsSummary awards={player.awards} />

			<div className="mt-3">
				<Note
					key={player.pid}
					note={player.note}
					info={{
						type: "player",
						pid: player.pid,
					}}
				/>
			</div>

			<NegotiationModal {...negotiationModal.props} />
		</div>
	);
};

export default TopStuff;
