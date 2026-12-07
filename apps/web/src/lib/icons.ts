import {
  Add01Icon,
  Alert02Icon,
  Analytics01Icon,
  Delete02Icon,
  Download04Icon,
  FilterIcon as FilterGlyph,
  InboxIcon,
  File01Icon,
  Key01Icon,
  Logout03Icon,
  Mail01Icon,
  MailAtSign01Icon,
  MailBlock01Icon,
  MailSend01Icon,
  Notification03Icon,
  PencilEdit02Icon,
  Settings02Icon,
  ShieldBanIcon,
  UnfoldMoreIcon,
  Upload04Icon,
  UserListIcon,
  UserMultipleIcon,
} from "@hugeicons/core-free-icons"
import { icon } from "@underpin/ui/icon"

/**
 * The app's one icon set. `@underpin/ui` ships no registry, so every glyph a screen renders is
 * named here once, and a concept keeps one glyph across the app.
 */

export const AlertIcon = icon(Alert02Icon, "AlertIcon")
export const BlocksIcon = icon(ShieldBanIcon, "BlocksIcon")
export const BroadcastsIcon = icon(MailAtSign01Icon, "BroadcastsIcon")
export const ChevronsUpDownIcon = icon(UnfoldMoreIcon, "ChevronsUpDownIcon")
export const ContactsIcon = icon(UserMultipleIcon, "ContactsIcon")
export const DeleteIcon = icon(Delete02Icon, "DeleteIcon")
export const DownloadIcon = icon(Download04Icon, "DownloadIcon")
export const EditIcon = icon(PencilEdit02Icon, "EditIcon")
export const FileIcon = icon(File01Icon, "FileIcon")
export const FilterIcon = icon(FilterGlyph, "FilterIcon")
export const KeyIcon = icon(Key01Icon, "KeyIcon")
export const LogoutIcon = icon(Logout03Icon, "LogoutIcon")
export const MailIcon = icon(Mail01Icon, "MailIcon")
export const MessagesIcon = icon(InboxIcon, "MessagesIcon")
export const OverviewIcon = icon(Analytics01Icon, "OverviewIcon")
export const PlusIcon = icon(Add01Icon, "PlusIcon")
export const SegmentsIcon = icon(UserListIcon, "SegmentsIcon")
export const SendingIcon = icon(MailSend01Icon, "SendingIcon")
export const SettingsIcon = icon(Settings02Icon, "SettingsIcon")
export const SuppressionsIcon = icon(MailBlock01Icon, "SuppressionsIcon")
export const TopicsIcon = icon(Notification03Icon, "TopicsIcon")
export const UploadIcon = icon(Upload04Icon, "UploadIcon")
