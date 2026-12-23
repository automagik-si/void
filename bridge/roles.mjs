/**
 * What a person may do in this Void, asked in one place.
 *
 * The owner is one person. An admin manages everything with them: canvas, cards, work, the copilot, its agents and the
 * terminals. `isOwner` is for what is about the owner and not about managing: their Arca approvals, their own page, what
 * they say to one other person, their devices, who is invited, and speaking as them. Everybody else gets what is open to all.
 */
export const isOwner = (human) => human?.role === "owner";
export const manages = (human) => isOwner(human) || human?.role === "admin";

/** The roles an invitation to the private address can carry, and what the owner reads before they give one. */
export const ROLES = { admin: "An admin can open the terminals of this computer and act there as you." };
/** The roles an Automagik ID invitation can carry. None of them manages. */
export const OPEN_ROLES = ["observer", "collaborator", "operator"];
