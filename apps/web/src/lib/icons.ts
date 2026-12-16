import Analytics01Icon from "@hugeicons/core-free-icons/Analytics01Icon"
import Clock01Icon from "@hugeicons/core-free-icons/Clock01Icon"
import Download04Icon from "@hugeicons/core-free-icons/Download04Icon"
import GlobeIcon from "@hugeicons/core-free-icons/GlobeIcon"
import InboxIcon from "@hugeicons/core-free-icons/InboxIcon"
import MailAtSign01Icon from "@hugeicons/core-free-icons/MailAtSign01Icon"
import MailBlock01Icon from "@hugeicons/core-free-icons/MailBlock01Icon"
import MailSend01Icon from "@hugeicons/core-free-icons/MailSend01Icon"
import Notification03Icon from "@hugeicons/core-free-icons/Notification03Icon"
import PencilEdit02Icon from "@hugeicons/core-free-icons/PencilEdit02Icon"
import SendIcon from "@hugeicons/core-free-icons/SendIcon"
import Shield01Icon from "@hugeicons/core-free-icons/Shield01Icon"
import ShieldBanIcon from "@hugeicons/core-free-icons/ShieldBanIcon"
import Upload04Icon from "@hugeicons/core-free-icons/Upload04Icon"
import UserListIcon from "@hugeicons/core-free-icons/UserListIcon"
import UserMultipleIcon from "@hugeicons/core-free-icons/UserMultipleIcon"
import { icon } from "@underpin/ui/icon"

/**
 * The icons Chute draws that `@underpin/ui/icons` does not ship. A screen imports a shared icon
 * from the library and every other icon from here, so a concept keeps one glyph across the app.
 * Each glyph comes from its own Hugeicons module: the package root re-exports the whole set,
 * which Vite's dev prebundler cannot tree-shake.
 */

export const BlocksIcon = icon(ShieldBanIcon, "BlocksIcon")
export const BroadcastsIcon = icon(MailAtSign01Icon, "BroadcastsIcon")
export const ClockIcon = icon(Clock01Icon, "ClockIcon")
export const ContactsIcon = icon(UserMultipleIcon, "ContactsIcon")
export const DownloadIcon = icon(Download04Icon, "DownloadIcon")
export const EditIcon = icon(PencilEdit02Icon, "EditIcon")
export const MessagesIcon = icon(InboxIcon, "MessagesIcon")
export const OverviewIcon = icon(Analytics01Icon, "OverviewIcon")
export const PaperPlaneIcon = icon(SendIcon, "PaperPlaneIcon")
export const RegionIcon = icon(GlobeIcon, "RegionIcon")
export const ReputationIcon = icon(Shield01Icon, "ReputationIcon")
export const SegmentsIcon = icon(UserListIcon, "SegmentsIcon")
export const SendingIcon = icon(MailSend01Icon, "SendingIcon")
export const SuppressionsIcon = icon(MailBlock01Icon, "SuppressionsIcon")
export const TopicsIcon = icon(Notification03Icon, "TopicsIcon")
export const UploadIcon = icon(Upload04Icon, "UploadIcon")
