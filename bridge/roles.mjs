/**
 * What a person may do in this Void, asked in one place.
 *
 * The owner is one person. An admin manages everything with them: canvas, cards, work, its agents and the terminals.
 * `isOwner` is for what is about the owner and not about managing: their Arca approvals, their own page, what they say to
 * the copilot or to one other person, their devices, who is invited, and speaking as them. An admin asks the copilot in a
 * talk of their own. Everybody else gets what is open to all.
 */
export const isOwner = (human) => human?.role === "owner";
export const manages = (human) => isOwner(human) || human?.role === "admin";

/** Somebody whose own space is elsewhere, in this one by a share (visits.mjs). `may` is what the share says. */
export const isVisitor = (human) => human?.role === "visitor";
export const mayEdit = (human) => isVisitor(human) && human.may === "edit";

/** The roles an invitation to the private address can carry, and what the owner reads before they give one. */
export const ROLES = { admin: "An admin can open the terminals of this computer and act there as you." };
/** The roles an Automagik ID invitation can carry. None of them manages. */
export const OPEN_ROLES = ["observer", "collaborator", "operator"];
