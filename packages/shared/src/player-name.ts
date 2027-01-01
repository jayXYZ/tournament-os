// The names a player chooses at account setup (CONTEXT.md "Player Name"):
// the validation the apps run as the form is filled in and the backend
// repeats on save, and the rule for which of them other players see.

export type ListedAs = "username" | "realName";

export type PlayerNames = {
  username: string;
  firstName: string;
  lastName: string;
  listedAs: ListedAs;
};

export type PlayerNamesDraft = Omit<PlayerNames, "listedAs"> & {
  // Unset until the player picks: no default publishes a real name for them.
  listedAs?: ListedAs;
};

export type PlayerNamesErrors = Partial<Record<keyof PlayerNames, string>>;

export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 20;
export const REAL_NAME_MAX_LENGTH = 40;

export const USERNAME_RULE = `${USERNAME_MIN_LENGTH}–${USERNAME_MAX_LENGTH} letters, numbers, hyphens or underscores.`;

const USERNAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
// Words the pairings and standings print in a name's place.
const RESERVED_USERNAMES = new Set(["bye", "unnamed", "unknown", "player"]);
// Control, bidi and other invisible characters can disguise or reorder a
// printed name. ZWNJ and ZWJ stay: some scripts need them.
const UNPRINTABLE = /(?![\u200c\u200d])[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

// Anything on both sides of an "@" reads as an email address, single-label
// domains, spaces and invisible characters included, since a pasted address
// can carry any of them. A handle written "@name" is not an address.
const EMAIL_SHAPED = /.@./s;

export function isEmailShaped(name: string) {
  return EMAIL_SHAPED.test(name);
}

// Usernames are unique whatever their capitalization.
export function usernameKey(username: string) {
  return username.trim().toLowerCase();
}

export function tidyName(name: string) {
  return name.trim().replace(/ +/g, " ");
}

function usernameError(username: string) {
  if (!username) return "Choose a username.";
  if (
    username.length < USERNAME_MIN_LENGTH ||
    username.length > USERNAME_MAX_LENGTH
  )
    return `Use ${USERNAME_MIN_LENGTH}–${USERNAME_MAX_LENGTH} characters.`;
  if (!USERNAME.test(username))
    return "Start with a letter or number, then use only letters, numbers, hyphens or underscores.";
  if (RESERVED_USERNAMES.has(usernameKey(username)))
    return "That username is reserved. Choose another.";
  return undefined;
}

function realNameError(name: string, label: string) {
  if (!name) return `Enter your ${label}.`;
  if (name.length > REAL_NAME_MAX_LENGTH)
    return `Use ${REAL_NAME_MAX_LENGTH} characters or fewer.`;
  // No player name may be an email address. Real names need no "@" at all.
  if (name.includes("@") || UNPRINTABLE.test(name) || !/\p{L}/u.test(name))
    return `Enter a valid ${label}.`;
  return undefined;
}

export function parsePlayerNames(
  draft: PlayerNamesDraft,
): { names: PlayerNames } | { errors: PlayerNamesErrors } {
  const username = draft.username.trim();
  const firstName = tidyName(draft.firstName);
  const lastName = tidyName(draft.lastName);
  const { listedAs } = draft;
  const found: PlayerNamesErrors = {
    username: usernameError(username),
    firstName: realNameError(firstName, "first name"),
    lastName: realNameError(lastName, "last name"),
    listedAs: listedAs ? undefined : "Choose how you want to be listed.",
  };
  const errors = Object.fromEntries(
    Object.entries(found).filter(([, message]) => message !== undefined),
  ) as PlayerNamesErrors;
  if (!listedAs || Object.keys(errors).length > 0) return { errors };
  return { names: { username, firstName, lastName, listedAs } };
}

export function realName(names: Pick<PlayerNames, "firstName" | "lastName">) {
  return tidyName(`${names.firstName} ${names.lastName}`);
}

// The name pairings, standings and the public profile show.
export function listedName(names: PlayerNames) {
  return names.listedAs === "username" ? names.username : realName(names);
}
