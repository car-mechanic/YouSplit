import type { MyList } from "./api";
import { formatDate } from "./format";
import type { RecentList } from "./recentLists";

/** A card on the home page, no matter if it comes from the server or the browser. */
export interface ListCard {
  id: string;
  title: string;
  /** Second line: date of the last visit or a hint */
  subtitle: string;
  shared: boolean;
  /** Shows the menu with rename and delete (the server enforces it as well). */
  canManage: boolean;
}

export function fromServer(item: MyList): ListCard {
  const neverOpened = item.is_member ? "Mit dir geteilt" : "Von dir erstellt";
  return {
    id: item.id,
    title: item.title,
    subtitle: item.last_visit ? formatDate(item.last_visit) : neverOpened,
    shared: item.is_member,
    canManage: item.can_manage,
  };
}

/** Without Home Assistant there are no accounts: the link grants full access. */
export function fromBrowser(item: RecentList): ListCard {
  return {
    id: item.id,
    title: item.title,
    subtitle: formatDate(item.lastVisit),
    shared: false,
    canManage: true,
  };
}
