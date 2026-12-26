import { AppWindow } from 'pulsoicon-vue/icons/app-window'
import { Archive } from 'pulsoicon-vue/icons/archive'
import { ArrowDown } from 'pulsoicon-vue/icons/arrow-down'
import { ArrowUp } from 'pulsoicon-vue/icons/arrow-up'
import { Book } from 'pulsoicon-vue/icons/book'
import { Brain } from 'pulsoicon-vue/icons/brain'
import { ChartBar } from 'pulsoicon-vue/icons/chart-bar'
import { Check } from 'pulsoicon-vue/icons/check'
import { ChevronDown } from 'pulsoicon-vue/icons/chevron-down'
import { ChevronRight } from 'pulsoicon-vue/icons/chevron-right'
import { Clock } from 'pulsoicon-vue/icons/clock'
import { Copy } from 'pulsoicon-vue/icons/copy'
import { Crosshair } from 'pulsoicon-vue/icons/crosshair'
import { Database } from 'pulsoicon-vue/icons/database'
import { Ellipsis } from 'pulsoicon-vue/icons/ellipsis'
import { Eye } from 'pulsoicon-vue/icons/eye'
import { File } from 'pulsoicon-vue/icons/file'
import { Folder } from 'pulsoicon-vue/icons/folder'
import { Globe } from 'pulsoicon-vue/icons/globe'
import { Image } from 'pulsoicon-vue/icons/image'
import { Link } from 'pulsoicon-vue/icons/link'
import { ListChecks } from 'pulsoicon-vue/icons/list-checks'
import { Lock } from 'pulsoicon-vue/icons/lock'
import { LogOut } from 'pulsoicon-vue/icons/log-out'
import { Mail } from 'pulsoicon-vue/icons/mail'
import { Maximize2 } from 'pulsoicon-vue/icons/maximize-2'
import { Minimize2 } from 'pulsoicon-vue/icons/minimize-2'
import { Moon } from 'pulsoicon-vue/icons/moon'
import { PanelLeftClose } from 'pulsoicon-vue/icons/panel-left-close'
import { PanelLeftOpen } from 'pulsoicon-vue/icons/panel-left-open'
import { Paperclip } from 'pulsoicon-vue/icons/paperclip'
import { Pencil } from 'pulsoicon-vue/icons/pencil'
import { Pin } from 'pulsoicon-vue/icons/pin'
import { Play } from 'pulsoicon-vue/icons/play'
import { Plug } from 'pulsoicon-vue/icons/plug'
import { Plus } from 'pulsoicon-vue/icons/plus'
import { Puzzle } from 'pulsoicon-vue/icons/puzzle'
import { RefreshCw } from 'pulsoicon-vue/icons/refresh-cw'
import { Search } from 'pulsoicon-vue/icons/search'
import { Settings } from 'pulsoicon-vue/icons/settings'
import { Shield } from 'pulsoicon-vue/icons/shield'
import { Sparkle } from 'pulsoicon-vue/icons/sparkle'
import { Square } from 'pulsoicon-vue/icons/square'
import { SquarePen } from 'pulsoicon-vue/icons/square-pen'
import { Store } from 'pulsoicon-vue/icons/store'
import { Sun } from 'pulsoicon-vue/icons/sun'
import { Terminal } from 'pulsoicon-vue/icons/terminal'
import { Trash } from 'pulsoicon-vue/icons/trash'
import { TriangleAlert } from 'pulsoicon-vue/icons/triangle-alert'
import { Unlink } from 'pulsoicon-vue/icons/unlink'
import { User } from 'pulsoicon-vue/icons/user'
import { Users } from 'pulsoicon-vue/icons/users'
import { X } from 'pulsoicon-vue/icons/x'

/**
 * 站内语义名 → PulsoIcon。调用方不关心图形的来源和命名差异。
 */
const ICONS = {
  chart: ChartBar,
  plus: Plus,
  search: Search,
  'panel-close': PanelLeftClose,
  'panel-open': PanelLeftOpen,
  folder: Folder,
  settings: Settings,
  plug: Plug,
  database: Database,
  users: Users,
  puzzle: Puzzle,
  book: Book,
  clock: Clock,
  user: User,
  trash: Trash,
  pencil: Pencil,
  pin: Pin,
  archive: Archive,
  x: X,
  'arrow-up': ArrowUp,
  'arrow-down': ArrowDown,
  stop: Square,
  paperclip: Paperclip,
  image: Image,
  file: File,
  'chevron-down': ChevronDown,
  'chevron-right': ChevronRight,
  copy: Copy,
  check: Check,
  sun: Sun,
  moon: Moon,
  refresh: RefreshCw,
  play: Play,
  alert: TriangleAlert,
  tasks: ListChecks,
  sparkle: Sparkle,
  more: Ellipsis,
  terminal: Terminal,
  globe: Globe,
  'square-pen': SquarePen,
  expand: Maximize2,
  shrink: Minimize2,
  brain: Brain,
  'log-out': LogOut,
  crosshair: Crosshair,
  'app-window': AppWindow,
  link: Link,
  'link-off': Unlink,
  store: Store,
  eye: Eye,
  shield: Shield,
  mail: Mail,
  lock: Lock,
}

export const APP_ICON_FALLBACK = 'file'
export const APP_ICON_MAP = Object.freeze(Object.assign(Object.create(null), ICONS))

export function resolveAppIcon(name) {
  const known = typeof name === 'string' && Object.hasOwn(APP_ICON_MAP, name)
  const resolvedName = known ? name : APP_ICON_FALLBACK
  return {
    name: resolvedName,
    component: APP_ICON_MAP[resolvedName],
    fallback: !known,
  }
}
