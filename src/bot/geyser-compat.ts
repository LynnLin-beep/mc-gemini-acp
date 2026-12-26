/**
 * GeyserMC + Floodgate Bedrock Edition (BE) player compatibility utilities.
 *
 * When BE players join a Java server via GeyserMC + Floodgate, Floodgate adds a
 * configurable prefix (default ".") to their username (e.g. ".Steve") and may
 * replace spaces in Xbox gamertags with "_". These helpers ensure seamless matching
 * across owners, whisper, goToPlayer, lookAt, follow, and item giving.
 */

export function normalizePlayerBaseName(username: string, geyserPrefix = '.'): string {
  const trimmed = username.trim();
  const stripped =
    geyserPrefix && trimmed.startsWith(geyserPrefix)
      ? trimmed.slice(geyserPrefix.length)
      : trimmed;
  return stripped.toLowerCase();
}

export function isGeyserBedrockPlayer(username: string, geyserPrefix = '.'): boolean {
  if (!geyserPrefix) return false;
  return username.trim().startsWith(geyserPrefix);
}

/**
 * Matches an actual online username against a requested name or owner config entry.
 * Supports:
 * - Exact case-insensitive match ("Steve" === "steve", ".Steve" === ".steve")
 * - Prefix-tolerant match (config "Steve" matches Floodgate BE player ".Steve", and vice versa)
 * - Space-to-underscore Xbox gamertag normalization ("Player One" matches ".Player_One")
 */
export function matchesPlayerName(
  actualUsername: string,
  requestedName: string,
  geyserPrefix = '.'
): boolean {
  const aRaw = actualUsername.trim().toLowerCase();
  const rRaw = requestedName.trim().toLowerCase();
  if (!aRaw || !rRaw) return false;
  if (aRaw === rRaw) return true;

  const aBase = normalizePlayerBaseName(aRaw, geyserPrefix);
  const rBase = normalizePlayerBaseName(rRaw, geyserPrefix);
  if (aBase === rBase) return true;

  return aBase.replace(/_/g, ' ') === rBase.replace(/_/g, ' ');
}

/**
 * Resolves a requested player name (e.g. "Steve") to the exact online username
 * key in bot.players (e.g. ".Steve" for a GeyserMC BE player).
 */
export function resolveOnlinePlayerName(
  onlineUsernames: string[],
  requestedName: string,
  geyserPrefix = '.'
): string | null {
  const exact = onlineUsernames.find(
    (u) => u.toLowerCase() === requestedName.trim().toLowerCase()
  );
  if (exact) return exact;

  const matched = onlineUsernames.find((u) =>
    matchesPlayerName(u, requestedName, geyserPrefix)
  );
  return matched ?? null;
}
