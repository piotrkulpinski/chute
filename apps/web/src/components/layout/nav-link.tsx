import { createLink } from "@tanstack/react-router"
import { NavLink as RailRow } from "@underpin/ui/nav"

/**
 * The library's rail row as a router link, with the router's own typing for `to` and `params`.
 * TanStack Router sets `aria-current="page"` on a match, which the row's style reads.
 */
export const NavLink = createLink(RailRow)
