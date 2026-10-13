import clsx from "clsx";

export const ovrTierClass = (ovr: number) =>
	ovr >= 80
		? "gm-ovr-80"
		: ovr >= 70
			? "gm-ovr-70"
			: ovr >= 60
				? "gm-ovr-60"
				: "gm-ovr-low";

export const OvrBadge = ({
	ovr,
	className,
	title,
}: {
	ovr: number;
	className?: string;
	title?: string;
}) => {
	return (
		<span
			className={clsx("gm-ovr", ovrTierClass(ovr), className)}
			title={title}
		>
			{ovr}
		</span>
	);
};
