import { Cog } from "lucide-react";
import type { ReactNode } from "react";

import { initials } from "../format";

const TINTS = ["blue", "sky", "navy", "green", "orange", "teal"] as const;

/** Stable tint from an id (or name): the same person always gets the same colour. */
export function tintFor(seed: string): (typeof TINTS)[number] {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  return TINTS[hash % TINTS.length] ?? "blue";
}

export type AvatarSize = 24 | 32 | 40 | 56 | 80;

/** Initials on a tint pair. Decorative: the name is always next to it. */
export function Avatar({
  name,
  seed,
  size = 32,
}: {
  name: string;
  seed?: string;
  size?: AvatarSize;
}) {
  return (
    <span
      className={`avatar avatar-${size} tint-${tintFor(seed || name)}`}
      aria-hidden="true"
      data-testid="avatar"
    >
      {initials(name)}
    </span>
  );
}

/** The avatar of an action made by OrgFlow itself (setup, imports, scheduled work), not a person. */
export function SystemAvatar({ size = 32 }: { size?: AvatarSize }) {
  return (
    <span className={`avatar avatar-${size} avatar-system`} aria-hidden="true">
      <Cog size={size <= 24 ? 14 : 16} strokeWidth={1.75} />
    </span>
  );
}

/** Avatar + name (600) + secondary line, used wherever a person appears. */
export function PersonCell({
  name,
  seed,
  secondary,
  size = 32,
  link,
}: {
  name: string;
  seed?: string;
  secondary?: ReactNode;
  size?: AvatarSize;
  link?: ReactNode;
}) {
  return (
    <div className="person">
      <Avatar name={name} seed={seed} size={size} />
      <div className="person-text">
        <span className="person-name">{link ?? name}</span>
        {secondary ? <span className="person-secondary">{secondary}</span> : null}
      </div>
    </div>
  );
}
