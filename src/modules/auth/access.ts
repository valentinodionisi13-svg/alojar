/**
 * What the organization panel shows for the current request. Pure, so the rule is tested without a browser.
 * - "member": the account has an active membership, show the panel.
 * - "sign_in": nobody is signed in, send the person to the sign-in screen.
 * - "no_organization": someone is signed in, the lookup worked and the account belongs to no organization. It must
 *   NOT end in a 404: the person needs a way out and a way to use another account.
 * - "unavailable": the lookup FAILED. We do not know whether the account has an organization, so we show a retry
 *   screen: never the panel (no access is granted) and never "no organization" (that would be a false statement).
 */
export type PanelAccess = "member" | "sign_in" | "no_organization" | "unavailable";

export type MemberStatus = "member" | "no_session" | "no_membership" | "error";

export function resolvePanelAccess(status: MemberStatus): PanelAccess {
  switch (status) {
    case "member":
      return "member";
    case "no_session":
      return "sign_in";
    case "no_membership":
      return "no_organization";
    case "error":
      return "unavailable";
  }
}
