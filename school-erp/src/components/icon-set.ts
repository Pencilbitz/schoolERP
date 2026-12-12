/**
 * The app's icons, drawn from Hugeicons (https://hugeicons.com).
 *
 * Every glyph in the product comes from here. Each export keeps the name the
 * call sites already used — `<Users />`, `<ArrowRight />`, `<Loader2 />` — and
 * draws the Hugeicons glyph mapped to it below, so swapping the icon set
 * (2026-12-12, from Lucide) changed this file and the import path, not the
 * thousand-odd places an icon is rendered.
 *
 * Server-safe: no `'use client'`, no hooks, so a server component renders these
 * straight to SVG. To pass an icon AS A PROP from a server file to a client
 * component, import it from `@/components/icons` instead (the `'use client'`
 * re-export) — a plain function cannot cross that boundary.
 *
 * ── Adding an icon ────────────────────────────────────────────────────────
 * Pick the glyph at https://hugeicons.com/icons (free set:
 * `@hugeicons/core-free-icons`), import it below as `Hi<Name>`, add one
 * `export const` line, then run `node scripts/generate-icon-exports.mjs` so
 * `@/components/icons` re-exports it too. `tsc --noEmit` stops on a name that
 * is missing from either file.
 *
 * The mapping is by MEANING, not by name: Hugeicons' `ArrowRight01` is a
 * chevron, so `ArrowRight` (an arrow with a shaft) is `ArrowRight02` and only
 * `ChevronRight` is `ArrowRight01`.
 */
import { createElement, type JSX, type Ref } from 'react';
import { HugeiconsIcon, type HugeiconsIconProps, type IconSvgElement } from '@hugeicons/react';
import {
  Activity01Icon as HiActivity01,
  Add01Icon as HiAdd01,
  AddCircleIcon as HiAddCircle,
  Agreement01Icon as HiAgreement01,
  AirplaneTakeOff01Icon as HiAirplaneTakeOff01,
  AlarmClockIcon as HiAlarmClock,
  Alert02Icon as HiAlert02,
  AlertCircleIcon as HiAlertCircle,
  AlertDiamondIcon as HiAlertDiamond,
  AnalyticsDownIcon as HiAnalyticsDown,
  AnalyticsUpIcon as HiAnalyticsUp,
  ArchiveArrowUpIcon as HiArchiveArrowUp,
  ArchiveIcon as HiArchive,
  ArrowDataTransferHorizontalIcon as HiArrowDataTransferHorizontal,
  ArrowDown01Icon as HiArrowDown01,
  ArrowDown02Icon as HiArrowDown02,
  ArrowDownLeft01Icon as HiArrowDownLeft01,
  ArrowDownRight01Icon as HiArrowDownRight01,
  ArrowExpand01Icon as HiArrowExpand01,
  ArrowLeft01Icon as HiArrowLeft01,
  ArrowLeft02Icon as HiArrowLeft02,
  ArrowLeftDoubleIcon as HiArrowLeftDouble,
  ArrowLeftRightIcon as HiArrowLeftRight,
  ArrowRight01Icon as HiArrowRight01,
  ArrowRight02Icon as HiArrowRight02,
  ArrowRightDoubleIcon as HiArrowRightDouble,
  ArrowShrink01Icon as HiArrowShrink01,
  ArrowTurnDownIcon as HiArrowTurnDown,
  ArrowTurnForwardIcon as HiArrowTurnForward,
  ArrowUp01Icon as HiArrowUp01,
  ArrowUp02Icon as HiArrowUp02,
  ArrowUpDownIcon as HiArrowUpDown,
  ArrowUpRight01Icon as HiArrowUpRight01,
  AtIcon as HiAt,
  AttachmentIcon as HiAttachment,
  Award01Icon as HiAward01,
  BeachIcon as HiBeach,
  BirthdayCakeIcon as HiBirthdayCake,
  Book04Icon as HiBook04,
  BookBookmark01Icon as HiBookBookmark01,
  BookOpen01Icon as HiBookOpen01,
  BookOpen02Icon as HiBookOpen02,
  Bookmark01Icon as HiBookmark01,
  BrainIcon as HiBrain,
  Briefcase01Icon as HiBriefcase01,
  BubbleChatIcon as HiBubbleChat,
  Bug01Icon as HiBug01,
  Building02Icon as HiBuilding02,
  Building03Icon as HiBuilding03,
  Bus01Icon as HiBus01,
  Bus02Icon as HiBus02,
  CalculatorIcon as HiCalculator,
  Calendar01Icon as HiCalendar01,
  Calendar02Icon as HiCalendar02,
  Calendar03Icon as HiCalendar03,
  CalendarBlock01Icon as HiCalendarBlock01,
  CalendarCheckIn01Icon as HiCalendarCheckIn01,
  CalendarRemove01Icon as HiCalendarRemove01,
  Call02Icon as HiCall02,
  Camera01Icon as HiCamera01,
  CameraOff01Icon as HiCameraOff01,
  Cancel01Icon as HiCancel01,
  CancelCircleIcon as HiCancelCircle,
  Car01Icon as HiCar01,
  Cardiogram01Icon as HiCardiogram01,
  Certificate01Icon as HiCertificate01,
  Chair01Icon as HiChair01,
  ChampionIcon as HiChampion,
  ChartColumnIcon as HiChartColumn,
  ChartLineData01Icon as HiChartLineData01,
  CheckListIcon as HiCheckList,
  CheckmarkBadge01Icon as HiCheckmarkBadge01,
  CheckmarkCircle01Icon as HiCheckmarkCircle01,
  CheckmarkCircle02Icon as HiCheckmarkCircle02,
  ChurchIcon as HiChurch,
  CircleIcon as HiCircle,
  ClipboardIcon as HiClipboard,
  Clock01Icon as HiClock01,
  Clock03Icon as HiClock03,
  CloudUploadIcon as HiCloudUpload,
  Coffee01Icon as HiCoffee01,
  Coins01Icon as HiCoins01,
  CompassIcon as HiCompass,
  ComputerCheckIcon as HiComputerCheck,
  ComputerIcon as HiComputer,
  ConstructionIcon as HiConstruction,
  ContactIcon as HiContact,
  ContrastIcon as HiContrast,
  Copy01Icon as HiCopy01,
  CreditCardIcon as HiCreditCard,
  DashboardSpeed01Icon as HiDashboardSpeed01,
  DashboardSpeed02Icon as HiDashboardSpeed02,
  DashboardSquare01Icon as HiDashboardSquare01,
  DashboardSquareAddIcon as HiDashboardSquareAdd,
  DatabaseIcon as HiDatabase,
  Delete02Icon as HiDelete02,
  DiscountTag01Icon as HiDiscountTag01,
  DollarCircleIcon as HiDollarCircle,
  Door01Icon as HiDoor01,
  DoorIcon as HiDoor,
  Download01Icon as HiDownload01,
  DragDropVerticalIcon as HiDragDropVertical,
  DropletIcon as HiDroplet,
  Edit01Icon as HiEdit01,
  Edit02Icon as HiEdit02,
  EraserIcon as HiEraser,
  Exchange01Icon as HiExchange01,
  FaceIdIcon as HiFaceId,
  FavouriteIcon as HiFavourite,
  File01Icon as HiFile01,
  File02Icon as HiFile02,
  FileAddIcon as HiFileAdd,
  FileClockIcon as HiFileClock,
  FileDownloadIcon as HiFileDownload,
  FileEditIcon as HiFileEdit,
  FileExclamationPointIcon as HiFileExclamationPoint,
  FileMinusIcon as HiFileMinus,
  FileRemoveIcon as HiFileRemove,
  FileSearchIcon as HiFileSearch,
  FileUnknownIcon as HiFileUnknown,
  FileUploadIcon as HiFileUpload,
  FileValidationIcon as HiFileValidation,
  FileZipIcon as HiFileZip,
  Files01Icon as HiFiles01,
  Film01Icon as HiFilm01,
  FilterIcon as HiFilter,
  FilterRemoveIcon as HiFilterRemove,
  FingerPrintIcon as HiFingerPrint,
  FirstBracketIcon as HiFirstBracket,
  Flag01Icon as HiFlag01,
  FlashIcon as HiFlash,
  FloppyDiskIcon as HiFloppyDisk,
  FolderAddIcon as HiFolderAdd,
  FolderOpenIcon as HiFolderOpen,
  FolderUploadIcon as HiFolderUpload,
  Forward01Icon as HiForward01,
  FuelIcon as HiFuel,
  GitBranchIcon as HiGitBranch,
  GitCompareIcon as HiGitCompare,
  GitMergeIcon as HiGitMerge,
  Globe02Icon as HiGlobe02,
  GlobeIcon as HiGlobe,
  HappyIcon as HiHappy,
  HardDriveIcon as HiHardDrive,
  HashtagIcon as HiHashtag,
  HeadingIcon as HiHeading,
  HeadsetIcon as HiHeadset,
  HelpCircleIcon as HiHelpCircle,
  HierarchyFilesIcon as HiHierarchyFiles,
  HierarchySquare01Icon as HiHierarchySquare01,
  Home01Icon as HiHome01,
  HourglassIcon as HiHourglass,
  IdIcon as HiId,
  Image01Icon as HiImage01,
  Image02Icon as HiImage02,
  ImageNotFound01Icon as HiImageNotFound01,
  ImageUploadIcon as HiImageUpload,
  InboxIcon as HiInbox,
  InformationCircleIcon as HiInformationCircle,
  InjectionIcon as HiInjection,
  Invoice01Icon as HiInvoice01,
  Invoice02Icon as HiInvoice02,
  Invoice03Icon as HiInvoice03,
  JudgeIcon as HiJudge,
  JusticeScale01Icon as HiJusticeScale01,
  Key02Icon as HiKey02,
  KeyboardIcon as HiKeyboard,
  LanguageCircleIcon as HiLanguageCircle,
  LaptopIcon as HiLaptop,
  Layers01Icon as HiLayers01,
  Layers02Icon as HiLayers02,
  Layout01Icon as HiLayout01,
  Layout2ColumnIcon as HiLayout2Column,
  Layout3RowIcon as HiLayout3Row,
  LayoutGridIcon as HiLayoutGrid,
  LeftToRightListNumberIcon as HiLeftToRightListNumber,
  LibraryIcon as HiLibrary,
  LifebuoyIcon as HiLifebuoy,
  Link02Icon as HiLink02,
  LinkSquare02Icon as HiLinkSquare02,
  ListViewIcon as HiListView,
  Loading03Icon as HiLoading03,
  Location01Icon as HiLocation01,
  LockIcon as HiLock,
  LockKeyIcon as HiLockKey,
  Login01Icon as HiLogin01,
  Logout01Icon as HiLogout01,
  MagicWand01Icon as HiMagicWand01,
  Mail01Icon as HiMail01,
  MailOpen01Icon as HiMailOpen01,
  MailReply01Icon as HiMailReply01,
  MailValidation01Icon as HiMailValidation01,
  Maximize01Icon as HiMaximize01,
  Maximize02Icon as HiMaximize02,
  Megaphone01Icon as HiMegaphone01,
  Menu01Icon as HiMenu01,
  Message01Icon as HiMessage01,
  Message02Icon as HiMessage02,
  MessageAdd01Icon as HiMessageAdd01,
  MessageCancel01Icon as HiMessageCancel01,
  MessageMultiple01Icon as HiMessageMultiple01,
  MessageNotification01Icon as HiMessageNotification01,
  MessageQuestionIcon as HiMessageQuestion,
  Mic01Icon as HiMic01,
  MicOff01Icon as HiMicOff01,
  MinusSignCircleIcon as HiMinusSignCircle,
  MinusSignIcon as HiMinusSign,
  Money01Icon as HiMoney01,
  MoonIcon as HiMoon,
  MoreHorizontalCircle01Icon as HiMoreHorizontalCircle01,
  MoreHorizontalIcon as HiMoreHorizontal,
  MoreVerticalIcon as HiMoreVertical,
  Mortarboard01Icon as HiMortarboard01,
  MoveRightIcon as HiMoveRight,
  MusicNote01Icon as HiMusicNote01,
  NextIcon as HiNext,
  Notebook01Icon as HiNotebook01,
  Notification01Icon as HiNotification01,
  NotificationBubbleIcon as HiNotificationBubble,
  NotificationOff01Icon as HiNotificationOff01,
  OctagonXIcon as HiOctagonX,
  Package01Icon as HiPackage01,
  PackageAddIcon as HiPackageAdd,
  PackageDeliveredIcon as HiPackageDelivered,
  PackageIcon as HiPackage,
  PackageOpenIcon as HiPackageOpen,
  PackageRemoveIcon as HiPackageRemove,
  PaintBoardIcon as HiPaintBoard,
  PanelLeftCloseIcon as HiPanelLeftClose,
  PanelLeftOpenIcon as HiPanelLeftOpen,
  PartyIcon as HiParty,
  PauseCircleIcon as HiPauseCircle,
  Pen01Icon as HiPen01,
  PenTool01Icon as HiPenTool01,
  PencilEdit01Icon as HiPencilEdit01,
  PencilIcon as HiPencil,
  PercentIcon as HiPercent,
  PieChartIcon as HiPieChart,
  PinIcon as HiPin,
  PinOffIcon as HiPinOff,
  PlayCircleIcon as HiPlayCircle,
  PlayIcon as HiPlay,
  Plug01Icon as HiPlug01,
  PowerServiceIcon as HiPowerService,
  PrinterIcon as HiPrinter,
  QrCodeIcon as HiQrCode,
  QuoteUpIcon as HiQuoteUp,
  Redo02Icon as HiRedo02,
  RefreshIcon as HiRefresh,
  RepeatIcon as HiRepeat,
  RoadLocation01Icon as HiRoadLocation01,
  RoadWaysideIcon as HiRoadWayside,
  RotateClockwiseIcon as HiRotateClockwise,
  RotateLeft01Icon as HiRotateLeft01,
  Route01Icon as HiRoute01,
  RulerIcon as HiRuler,
  RupeeCircleIcon as HiRupeeCircle,
  RupeeIcon as HiRupee,
  SatelliteIcon as HiSatellite,
  ScanIcon as HiScan,
  SchoolIcon as HiSchool,
  ScissorIcon as HiScissor,
  ScrollIcon as HiScroll,
  Search01Icon as HiSearch01,
  SearchRemoveIcon as HiSearchRemove,
  SecurityBlockIcon as HiSecurityBlock,
  SecurityCheckIcon as HiSecurityCheck,
  SecurityWarningIcon as HiSecurityWarning,
  SentIcon as HiSent,
  ServerStack01Icon as HiServerStack01,
  Settings01Icon as HiSettings01,
  Settings02Icon as HiSettings02,
  ShapesIcon as HiShapes,
  Shield01Icon as HiShield01,
  ShoppingCart01Icon as HiShoppingCart01,
  ShutDownIcon as HiShutDown,
  SidebarBottomIcon as HiSidebarBottom,
  SigmaIcon as HiSigma,
  SignatureIcon as HiSignature,
  SlidersHorizontalIcon as HiSlidersHorizontal,
  SlidersVerticalIcon as HiSlidersVertical,
  SmartPhone01Icon as HiSmartPhone01,
  SmileIcon as HiSmile,
  SnowIcon as HiSnow,
  SourceCodeIcon as HiSourceCode,
  SparklesIcon as HiSparkles,
  SplitIcon as HiSplit,
  SquareIcon as HiSquare,
  SquareUnlock01Icon as HiSquareUnlock01,
  StampIcon as HiStamp,
  StarIcon as HiStar,
  StarOffIcon as HiStarOff,
  StethoscopeIcon as HiStethoscope,
  StickyNote01Icon as HiStickyNote01,
  Store01Icon as HiStore01,
  Sun01Icon as HiSun01,
  SunriseIcon as HiSunrise,
  SunsetIcon as HiSunset,
  SwatchIcon as HiSwatch,
  Table01Icon as HiTable01,
  Table02Icon as HiTable02,
  Tag01Icon as HiTag01,
  TagsIcon as HiTags,
  Target01Icon as HiTarget01,
  TaskAdd01Icon as HiTaskAdd01,
  TestTubeIcon as HiTestTube,
  TextAlignLeftIcon as HiTextAlignLeft,
  TextBoldIcon as HiTextBold,
  TextIcon as HiText,
  TextIndentIcon as HiTextIndent,
  TextItalicIcon as HiTextItalic,
  TextWrapIcon as HiTextWrap,
  ThumbsDownIcon as HiThumbsDown,
  ThumbsUpIcon as HiThumbsUp,
  Tick01Icon as HiTick01,
  TickDouble01Icon as HiTickDouble01,
  Ticket01Icon as HiTicket01,
  Ticket02Icon as HiTicket02,
  TimeQuarterPassIcon as HiTimeQuarterPass,
  TimeScheduleIcon as HiTimeSchedule,
  Timer01Icon as HiTimer01,
  ToggleOffIcon as HiToggleOff,
  TruckIcon as HiTruck,
  UnavailableIcon as HiUnavailable,
  Undo02Icon as HiUndo02,
  UnfoldMoreIcon as HiUnfoldMore,
  Unlink02Icon as HiUnlink02,
  Upload01Icon as HiUpload01,
  UserAdd01Icon as HiUserAdd01,
  UserCheck01Icon as HiUserCheck01,
  UserCircleIcon as HiUserCircle,
  UserGroupIcon as HiUserGroup,
  UserIcon as HiUser,
  UserMinus01Icon as HiUserMinus01,
  UserRemove01Icon as HiUserRemove01,
  UserSearch01Icon as HiUserSearch01,
  UserSettings01Icon as HiUserSettings01,
  VariableIcon as HiVariable,
  Video01Icon as HiVideo01,
  ViewIcon as HiView,
  ViewOffIcon as HiViewOff,
  VolumeHighIcon as HiVolumeHigh,
  VolumeMute01Icon as HiVolumeMute01,
  Wallet01Icon as HiWallet01,
  WarehouseIcon as HiWarehouse,
  Wifi01Icon as HiWifi01,
  WifiOff01Icon as HiWifiOff01,
  WorkflowCircle01Icon as HiWorkflowCircle01,
  Wrench01Icon as HiWrench01,
  Xls02Icon as HiXls02,
} from '@hugeicons/core-free-icons';

/** What every icon accepts: SVG attributes plus Hugeicons' size and stroke. */
export type IconProps = Omit<HugeiconsIconProps, 'icon' | 'altIcon' | 'showAlt'> & {
  ref?: Ref<SVGSVGElement>;
};

/** An icon component — the type of `Users`, `Plus` and the rest. */
export type AppIcon = {
  (props: IconProps): JSX.Element;
  displayName?: string;
};

/**
 * Decorative by default, as the old set was: hidden from assistive tech unless
 * the call site labels it, in which case it is left for the label to describe.
 */
function icon(glyph: IconSvgElement, name: string): AppIcon {
  const Icon: AppIcon = (props) => {
    const labelled =
      props['aria-label'] != null || props['aria-labelledby'] != null || props.role != null;
    // `createElement`, not JSX, so this file is plain `.ts` the CI scripts can
    // load under Node's type stripping (which does not compile JSX).
    return createElement(HugeiconsIcon, {
      icon: glyph,
      'aria-hidden': labelled ? undefined : true,
      ...props,
    });
  };
  Icon.displayName = name;
  return Icon;
}

export const Activity = /* @__PURE__ */ icon(HiActivity01, 'Activity');
export const AlarmClock = /* @__PURE__ */ icon(HiAlarmClock, 'AlarmClock');
export const AlertCircle = /* @__PURE__ */ icon(HiAlertCircle, 'AlertCircle');
export const AlertTriangle = /* @__PURE__ */ icon(HiAlert02, 'AlertTriangle');
export const AlignLeft = /* @__PURE__ */ icon(HiTextAlignLeft, 'AlignLeft');
export const Archive = /* @__PURE__ */ icon(HiArchive, 'Archive');
export const ArchiveRestore = /* @__PURE__ */ icon(HiArchiveArrowUp, 'ArchiveRestore');
export const Armchair = /* @__PURE__ */ icon(HiChair01, 'Armchair');
export const ArrowDown = /* @__PURE__ */ icon(HiArrowDown02, 'ArrowDown');
export const ArrowDownLeft = /* @__PURE__ */ icon(HiArrowDownLeft01, 'ArrowDownLeft');
export const ArrowDownRight = /* @__PURE__ */ icon(HiArrowDownRight01, 'ArrowDownRight');
export const ArrowDownUp = /* @__PURE__ */ icon(HiArrowUpDown, 'ArrowDownUp');
export const ArrowLeft = /* @__PURE__ */ icon(HiArrowLeft02, 'ArrowLeft');
export const ArrowLeftRight = /* @__PURE__ */ icon(HiArrowLeftRight, 'ArrowLeftRight');
export const ArrowRight = /* @__PURE__ */ icon(HiArrowRight02, 'ArrowRight');
export const ArrowRightLeft = /* @__PURE__ */ icon(HiArrowDataTransferHorizontal, 'ArrowRightLeft');
export const ArrowUp = /* @__PURE__ */ icon(HiArrowUp02, 'ArrowUp');
export const ArrowUpDown = /* @__PURE__ */ icon(HiArrowUpDown, 'ArrowUpDown');
export const ArrowUpRight = /* @__PURE__ */ icon(HiArrowUpRight01, 'ArrowUpRight');
export const AtSign = /* @__PURE__ */ icon(HiAt, 'AtSign');
export const Award = /* @__PURE__ */ icon(HiAward01, 'Award');
export const BadgeCheck = /* @__PURE__ */ icon(HiCheckmarkBadge01, 'BadgeCheck');
export const BadgeIndianRupee = /* @__PURE__ */ icon(HiRupeeCircle, 'BadgeIndianRupee');
export const BadgePercent = /* @__PURE__ */ icon(HiDiscountTag01, 'BadgePercent');
export const Ban = /* @__PURE__ */ icon(HiUnavailable, 'Ban');
export const Banknote = /* @__PURE__ */ icon(HiMoney01, 'Banknote');
export const BarChart3 = /* @__PURE__ */ icon(HiChartColumn, 'BarChart3');
export const Bell = /* @__PURE__ */ icon(HiNotification01, 'Bell');
export const BellOff = /* @__PURE__ */ icon(HiNotificationOff01, 'BellOff');
export const BellRing = /* @__PURE__ */ icon(HiNotificationBubble, 'BellRing');
export const Blocks = /* @__PURE__ */ icon(HiDashboardSquareAdd, 'Blocks');
export const Bold = /* @__PURE__ */ icon(HiTextBold, 'Bold');
export const BookMarked = /* @__PURE__ */ icon(HiBookBookmark01, 'BookMarked');
export const BookOpen = /* @__PURE__ */ icon(HiBookOpen01, 'BookOpen');
export const BookOpenCheck = /* @__PURE__ */ icon(HiBookOpen02, 'BookOpenCheck');
export const BookUser = /* @__PURE__ */ icon(HiBook04, 'BookUser');
export const Bookmark = /* @__PURE__ */ icon(HiBookmark01, 'Bookmark');
export const Box = /* @__PURE__ */ icon(HiPackage, 'Box');
export const Boxes = /* @__PURE__ */ icon(HiPackage01, 'Boxes');
export const Braces = /* @__PURE__ */ icon(HiFirstBracket, 'Braces');
export const Brain = /* @__PURE__ */ icon(HiBrain, 'Brain');
export const Briefcase = /* @__PURE__ */ icon(HiBriefcase01, 'Briefcase');
export const Bug = /* @__PURE__ */ icon(HiBug01, 'Bug');
export const Building2 = /* @__PURE__ */ icon(HiBuilding02, 'Building2');
export const Bus = /* @__PURE__ */ icon(HiBus01, 'Bus');
export const BusFront = /* @__PURE__ */ icon(HiBus02, 'BusFront');
export const Cake = /* @__PURE__ */ icon(HiBirthdayCake, 'Cake');
export const CakeSlice = /* @__PURE__ */ icon(HiBirthdayCake, 'CakeSlice');
export const Calculator = /* @__PURE__ */ icon(HiCalculator, 'Calculator');
export const Calendar = /* @__PURE__ */ icon(HiCalendar01, 'Calendar');
export const CalendarCheck = /* @__PURE__ */ icon(HiCalendarCheckIn01, 'CalendarCheck');
export const CalendarClock = /* @__PURE__ */ icon(HiTimeSchedule, 'CalendarClock');
export const CalendarDays = /* @__PURE__ */ icon(HiCalendar02, 'CalendarDays');
export const CalendarOff = /* @__PURE__ */ icon(HiCalendarBlock01, 'CalendarOff');
export const CalendarRange = /* @__PURE__ */ icon(HiCalendar03, 'CalendarRange');
export const CalendarX = /* @__PURE__ */ icon(HiCalendarRemove01, 'CalendarX');
export const Camera = /* @__PURE__ */ icon(HiCamera01, 'Camera');
export const CameraOff = /* @__PURE__ */ icon(HiCameraOff01, 'CameraOff');
export const Car = /* @__PURE__ */ icon(HiCar01, 'Car');
export const CaseSensitive = /* @__PURE__ */ icon(HiText, 'CaseSensitive');
export const ChartLine = /* @__PURE__ */ icon(HiChartLineData01, 'ChartLine');
export const ChartNoAxesColumn = /* @__PURE__ */ icon(HiChartColumn, 'ChartNoAxesColumn');
export const Check = /* @__PURE__ */ icon(HiTick01, 'Check');
export const CheckCheck = /* @__PURE__ */ icon(HiTickDouble01, 'CheckCheck');
export const CheckCircle = /* @__PURE__ */ icon(HiCheckmarkCircle01, 'CheckCircle');
export const CheckCircle2 = /* @__PURE__ */ icon(HiCheckmarkCircle02, 'CheckCircle2');
export const CheckIcon = /* @__PURE__ */ icon(HiTick01, 'CheckIcon');
export const ChevronDown = /* @__PURE__ */ icon(HiArrowDown01, 'ChevronDown');
export const ChevronDownIcon = /* @__PURE__ */ icon(HiArrowDown01, 'ChevronDownIcon');
export const ChevronLeft = /* @__PURE__ */ icon(HiArrowLeft01, 'ChevronLeft');
export const ChevronRight = /* @__PURE__ */ icon(HiArrowRight01, 'ChevronRight');
export const ChevronRightIcon = /* @__PURE__ */ icon(HiArrowRight01, 'ChevronRightIcon');
export const ChevronUp = /* @__PURE__ */ icon(HiArrowUp01, 'ChevronUp');
export const ChevronUpIcon = /* @__PURE__ */ icon(HiArrowUp01, 'ChevronUpIcon');
export const ChevronsLeft = /* @__PURE__ */ icon(HiArrowLeftDouble, 'ChevronsLeft');
export const ChevronsRight = /* @__PURE__ */ icon(HiArrowRightDouble, 'ChevronsRight');
export const ChevronsUpDown = /* @__PURE__ */ icon(HiUnfoldMore, 'ChevronsUpDown');
export const Church = /* @__PURE__ */ icon(HiChurch, 'Church');
export const Circle = /* @__PURE__ */ icon(HiCircle, 'Circle');
export const CircleAlert = /* @__PURE__ */ icon(HiAlertCircle, 'CircleAlert');
export const CircleCheck = /* @__PURE__ */ icon(HiCheckmarkCircle01, 'CircleCheck');
export const CircleCheckBig = /* @__PURE__ */ icon(HiCheckmarkCircle02, 'CircleCheckBig');
export const CircleCheckIcon = /* @__PURE__ */ icon(HiCheckmarkCircle01, 'CircleCheckIcon');
export const CircleDashed = /* @__PURE__ */ icon(HiCircle, 'CircleDashed');
export const CircleDollarSign = /* @__PURE__ */ icon(HiDollarCircle, 'CircleDollarSign');
export const CircleDot = /* @__PURE__ */ icon(HiCircle, 'CircleDot');
export const CircleEllipsis = /* @__PURE__ */ icon(HiMoreHorizontalCircle01, 'CircleEllipsis');
export const CircleGauge = /* @__PURE__ */ icon(HiDashboardSpeed01, 'CircleGauge');
export const CircleHelp = /* @__PURE__ */ icon(HiHelpCircle, 'CircleHelp');
export const CircleIcon = /* @__PURE__ */ icon(HiCircle, 'CircleIcon');
export const CircleOff = /* @__PURE__ */ icon(HiUnavailable, 'CircleOff');
export const CircleSlash = /* @__PURE__ */ icon(HiUnavailable, 'CircleSlash');
export const CircleX = /* @__PURE__ */ icon(HiCancelCircle, 'CircleX');
export const ClipboardCheck = /* @__PURE__ */ icon(HiClipboard, 'ClipboardCheck');
export const ClipboardCopy = /* @__PURE__ */ icon(HiCopy01, 'ClipboardCopy');
export const ClipboardList = /* @__PURE__ */ icon(HiCheckList, 'ClipboardList');
export const ClipboardPlus = /* @__PURE__ */ icon(HiTaskAdd01, 'ClipboardPlus');
export const Clock = /* @__PURE__ */ icon(HiClock01, 'Clock');
export const Clock3 = /* @__PURE__ */ icon(HiClock03, 'Clock3');
export const Code2 = /* @__PURE__ */ icon(HiSourceCode, 'Code2');
export const Coffee = /* @__PURE__ */ icon(HiCoffee01, 'Coffee');
export const Coins = /* @__PURE__ */ icon(HiCoins01, 'Coins');
export const Columns2 = /* @__PURE__ */ icon(HiLayout2Column, 'Columns2');
export const Combine = /* @__PURE__ */ icon(HiGitMerge, 'Combine');
export const Compass = /* @__PURE__ */ icon(HiCompass, 'Compass');
export const Construction = /* @__PURE__ */ icon(HiConstruction, 'Construction');
export const Contact = /* @__PURE__ */ icon(HiContact, 'Contact');
export const Contrast = /* @__PURE__ */ icon(HiContrast, 'Contrast');
export const Copy = /* @__PURE__ */ icon(HiCopy01, 'Copy');
export const CopyPlus = /* @__PURE__ */ icon(HiCopy01, 'CopyPlus');
export const CornerDownRight = /* @__PURE__ */ icon(HiArrowTurnDown, 'CornerDownRight');
export const CornerRightDown = /* @__PURE__ */ icon(HiArrowTurnForward, 'CornerRightDown');
export const CreditCard = /* @__PURE__ */ icon(HiCreditCard, 'CreditCard');
export const Crosshair = /* @__PURE__ */ icon(HiTarget01, 'Crosshair');
export const Database = /* @__PURE__ */ icon(HiDatabase, 'Database');
export const DoorClosed = /* @__PURE__ */ icon(HiDoor, 'DoorClosed');
export const DoorOpen = /* @__PURE__ */ icon(HiDoor01, 'DoorOpen');
export const Download = /* @__PURE__ */ icon(HiDownload01, 'Download');
export const Droplet = /* @__PURE__ */ icon(HiDroplet, 'Droplet');
export const Edit = /* @__PURE__ */ icon(HiEdit01, 'Edit');
export const Edit2 = /* @__PURE__ */ icon(HiEdit02, 'Edit2');
export const Eraser = /* @__PURE__ */ icon(HiEraser, 'Eraser');
export const Expand = /* @__PURE__ */ icon(HiArrowExpand01, 'Expand');
export const ExternalLink = /* @__PURE__ */ icon(HiLinkSquare02, 'ExternalLink');
export const Eye = /* @__PURE__ */ icon(HiView, 'Eye');
export const EyeOff = /* @__PURE__ */ icon(HiViewOff, 'EyeOff');
export const File = /* @__PURE__ */ icon(HiFile01, 'File');
export const FileArchive = /* @__PURE__ */ icon(HiFileZip, 'FileArchive');
export const FileBadge = /* @__PURE__ */ icon(HiCertificate01, 'FileBadge');
export const FileCheck = /* @__PURE__ */ icon(HiFileValidation, 'FileCheck');
export const FileCheck2 = /* @__PURE__ */ icon(HiFileValidation, 'FileCheck2');
export const FileClock = /* @__PURE__ */ icon(HiFileClock, 'FileClock');
export const FileDown = /* @__PURE__ */ icon(HiFileDownload, 'FileDown');
export const FileEdit = /* @__PURE__ */ icon(HiFileEdit, 'FileEdit');
export const FileImage = /* @__PURE__ */ icon(HiImage01, 'FileImage');
export const FileMinus2 = /* @__PURE__ */ icon(HiFileMinus, 'FileMinus2');
export const FilePen = /* @__PURE__ */ icon(HiFileEdit, 'FilePen');
export const FilePlus2 = /* @__PURE__ */ icon(HiFileAdd, 'FilePlus2');
export const FileQuestion = /* @__PURE__ */ icon(HiFileUnknown, 'FileQuestion');
export const FileSearch = /* @__PURE__ */ icon(HiFileSearch, 'FileSearch');
export const FileSignature = /* @__PURE__ */ icon(HiSignature, 'FileSignature');
export const FileSpreadsheet = /* @__PURE__ */ icon(HiXls02, 'FileSpreadsheet');
export const FileStack = /* @__PURE__ */ icon(HiFiles01, 'FileStack');
export const FileText = /* @__PURE__ */ icon(HiFile02, 'FileText');
export const FileUp = /* @__PURE__ */ icon(HiFileUpload, 'FileUp');
export const FileWarning = /* @__PURE__ */ icon(HiFileExclamationPoint, 'FileWarning');
export const FileX = /* @__PURE__ */ icon(HiFileRemove, 'FileX');
export const FileX2 = /* @__PURE__ */ icon(HiFileRemove, 'FileX2');
export const Film = /* @__PURE__ */ icon(HiFilm01, 'Film');
export const Filter = /* @__PURE__ */ icon(HiFilter, 'Filter');
export const FilterX = /* @__PURE__ */ icon(HiFilterRemove, 'FilterX');
export const Fingerprint = /* @__PURE__ */ icon(HiFingerPrint, 'Fingerprint');
export const Flag = /* @__PURE__ */ icon(HiFlag01, 'Flag');
export const FlaskConical = /* @__PURE__ */ icon(HiTestTube, 'FlaskConical');
export const FolderOpen = /* @__PURE__ */ icon(HiFolderOpen, 'FolderOpen');
export const FolderPlus = /* @__PURE__ */ icon(HiFolderAdd, 'FolderPlus');
export const FolderUp = /* @__PURE__ */ icon(HiFolderUpload, 'FolderUp');
export const Forward = /* @__PURE__ */ icon(HiForward01, 'Forward');
export const Fuel = /* @__PURE__ */ icon(HiFuel, 'Fuel');
export const Gauge = /* @__PURE__ */ icon(HiDashboardSpeed02, 'Gauge');
export const Gavel = /* @__PURE__ */ icon(HiJudge, 'Gavel');
export const GitBranch = /* @__PURE__ */ icon(HiGitBranch, 'GitBranch');
export const GitCompare = /* @__PURE__ */ icon(HiGitCompare, 'GitCompare');
export const Globe = /* @__PURE__ */ icon(HiGlobe, 'Globe');
export const Globe2 = /* @__PURE__ */ icon(HiGlobe02, 'Globe2');
export const GraduationCap = /* @__PURE__ */ icon(HiMortarboard01, 'GraduationCap');
export const GripVertical = /* @__PURE__ */ icon(HiDragDropVertical, 'GripVertical');
export const HandCoins = /* @__PURE__ */ icon(HiCoins01, 'HandCoins');
export const HardDrive = /* @__PURE__ */ icon(HiHardDrive, 'HardDrive');
export const Hash = /* @__PURE__ */ icon(HiHashtag, 'Hash');
export const Heading = /* @__PURE__ */ icon(HiHeading, 'Heading');
export const Headset = /* @__PURE__ */ icon(HiHeadset, 'Headset');
export const Heart = /* @__PURE__ */ icon(HiFavourite, 'Heart');
export const HeartHandshake = /* @__PURE__ */ icon(HiAgreement01, 'HeartHandshake');
export const HeartPulse = /* @__PURE__ */ icon(HiCardiogram01, 'HeartPulse');
export const History = /* @__PURE__ */ icon(HiTimeQuarterPass, 'History');
export const Home = /* @__PURE__ */ icon(HiHome01, 'Home');
export const Hourglass = /* @__PURE__ */ icon(HiHourglass, 'Hourglass');
export const House = /* @__PURE__ */ icon(HiHome01, 'House');
export const IdCard = /* @__PURE__ */ icon(HiId, 'IdCard');
export const Image = /* @__PURE__ */ icon(HiImage01, 'Image');
export const ImageOff = /* @__PURE__ */ icon(HiImageNotFound01, 'ImageOff');
export const ImageUp = /* @__PURE__ */ icon(HiImageUpload, 'ImageUp');
export const Images = /* @__PURE__ */ icon(HiImage02, 'Images');
export const Inbox = /* @__PURE__ */ icon(HiInbox, 'Inbox');
export const Indent = /* @__PURE__ */ icon(HiTextIndent, 'Indent');
export const IndianRupee = /* @__PURE__ */ icon(HiRupee, 'IndianRupee');
export const Info = /* @__PURE__ */ icon(HiInformationCircle, 'Info');
export const InfoIcon = /* @__PURE__ */ icon(HiInformationCircle, 'InfoIcon');
export const Italic = /* @__PURE__ */ icon(HiTextItalic, 'Italic');
export const KeyRound = /* @__PURE__ */ icon(HiKey02, 'KeyRound');
export const Keyboard = /* @__PURE__ */ icon(HiKeyboard, 'Keyboard');
export const Landmark = /* @__PURE__ */ icon(HiBuilding03, 'Landmark');
export const Languages = /* @__PURE__ */ icon(HiLanguageCircle, 'Languages');
export const Laptop = /* @__PURE__ */ icon(HiLaptop, 'Laptop');
export const Layers = /* @__PURE__ */ icon(HiLayers01, 'Layers');
export const LayoutDashboard = /* @__PURE__ */ icon(HiDashboardSquare01, 'LayoutDashboard');
export const LayoutGrid = /* @__PURE__ */ icon(HiLayoutGrid, 'LayoutGrid');
export const LayoutTemplate = /* @__PURE__ */ icon(HiLayout01, 'LayoutTemplate');
export const Library = /* @__PURE__ */ icon(HiLibrary, 'Library');
export const LifeBuoy = /* @__PURE__ */ icon(HiLifebuoy, 'LifeBuoy');
export const LineChart = /* @__PURE__ */ icon(HiChartLineData01, 'LineChart');
export const Link2 = /* @__PURE__ */ icon(HiLink02, 'Link2');
export const Link2Off = /* @__PURE__ */ icon(HiUnlink02, 'Link2Off');
export const List = /* @__PURE__ */ icon(HiListView, 'List');
export const ListChecks = /* @__PURE__ */ icon(HiCheckList, 'ListChecks');
export const ListFilter = /* @__PURE__ */ icon(HiFilter, 'ListFilter');
export const ListOrdered = /* @__PURE__ */ icon(HiLeftToRightListNumber, 'ListOrdered');
export const ListTodo = /* @__PURE__ */ icon(HiCheckList, 'ListTodo');
export const ListTree = /* @__PURE__ */ icon(HiHierarchyFiles, 'ListTree');
export const Loader2 = /* @__PURE__ */ icon(HiLoading03, 'Loader2');
export const Loader2Icon = /* @__PURE__ */ icon(HiLoading03, 'Loader2Icon');
export const Lock = /* @__PURE__ */ icon(HiLock, 'Lock');
export const LockKeyhole = /* @__PURE__ */ icon(HiLockKey, 'LockKeyhole');
export const LockOpen = /* @__PURE__ */ icon(HiSquareUnlock01, 'LockOpen');
export const LogIn = /* @__PURE__ */ icon(HiLogin01, 'LogIn');
export const LogOut = /* @__PURE__ */ icon(HiLogout01, 'LogOut');
export const Mail = /* @__PURE__ */ icon(HiMail01, 'Mail');
export const MailCheck = /* @__PURE__ */ icon(HiMailValidation01, 'MailCheck');
export const MailOpen = /* @__PURE__ */ icon(HiMailOpen01, 'MailOpen');
export const MapPin = /* @__PURE__ */ icon(HiLocation01, 'MapPin');
export const Maximize = /* @__PURE__ */ icon(HiMaximize01, 'Maximize');
export const Maximize2 = /* @__PURE__ */ icon(HiMaximize02, 'Maximize2');
export const Megaphone = /* @__PURE__ */ icon(HiMegaphone01, 'Megaphone');
export const Menu = /* @__PURE__ */ icon(HiMenu01, 'Menu');
export const MessageCircle = /* @__PURE__ */ icon(HiBubbleChat, 'MessageCircle');
export const MessageSquare = /* @__PURE__ */ icon(HiMessage01, 'MessageSquare');
export const MessageSquareDot = /* @__PURE__ */ icon(HiMessageNotification01, 'MessageSquareDot');
export const MessageSquarePlus = /* @__PURE__ */ icon(HiMessageAdd01, 'MessageSquarePlus');
export const MessageSquareQuote = /* @__PURE__ */ icon(HiMessageQuestion, 'MessageSquareQuote');
export const MessageSquareText = /* @__PURE__ */ icon(HiMessage02, 'MessageSquareText');
export const MessageSquareWarning = /* @__PURE__ */ icon(HiMessageCancel01, 'MessageSquareWarning');
export const MessagesSquare = /* @__PURE__ */ icon(HiMessageMultiple01, 'MessagesSquare');
export const Mic = /* @__PURE__ */ icon(HiMic01, 'Mic');
export const MicOff = /* @__PURE__ */ icon(HiMicOff01, 'MicOff');
export const Milestone = /* @__PURE__ */ icon(HiRoadLocation01, 'Milestone');
export const Minus = /* @__PURE__ */ icon(HiMinusSign, 'Minus');
export const MinusCircle = /* @__PURE__ */ icon(HiMinusSignCircle, 'MinusCircle');
export const MinusIcon = /* @__PURE__ */ icon(HiMinusSign, 'MinusIcon');
export const Monitor = /* @__PURE__ */ icon(HiComputer, 'Monitor');
export const MonitorCheck = /* @__PURE__ */ icon(HiComputerCheck, 'MonitorCheck');
export const Moon = /* @__PURE__ */ icon(HiMoon, 'Moon');
export const MoreHorizontal = /* @__PURE__ */ icon(HiMoreHorizontal, 'MoreHorizontal');
export const MoreVertical = /* @__PURE__ */ icon(HiMoreVertical, 'MoreVertical');
export const MoveRight = /* @__PURE__ */ icon(HiMoveRight, 'MoveRight');
export const MoveVertical = /* @__PURE__ */ icon(HiArrowUpDown, 'MoveVertical');
export const Music = /* @__PURE__ */ icon(HiMusicNote01, 'Music');
export const Network = /* @__PURE__ */ icon(HiHierarchySquare01, 'Network');
export const NotebookPen = /* @__PURE__ */ icon(HiNotebook01, 'NotebookPen');
export const OctagonAlert = /* @__PURE__ */ icon(HiAlertDiamond, 'OctagonAlert');
export const OctagonXIcon = /* @__PURE__ */ icon(HiOctagonX, 'OctagonXIcon');
export const Package = /* @__PURE__ */ icon(HiPackage, 'Package');
export const Package2 = /* @__PURE__ */ icon(HiPackage01, 'Package2');
export const PackageCheck = /* @__PURE__ */ icon(HiPackageDelivered, 'PackageCheck');
export const PackageOpen = /* @__PURE__ */ icon(HiPackageOpen, 'PackageOpen');
export const PackagePlus = /* @__PURE__ */ icon(HiPackageAdd, 'PackagePlus');
export const PackageX = /* @__PURE__ */ icon(HiPackageRemove, 'PackageX');
export const Palette = /* @__PURE__ */ icon(HiPaintBoard, 'Palette');
export const Palmtree = /* @__PURE__ */ icon(HiBeach, 'Palmtree');
export const PanelBottom = /* @__PURE__ */ icon(HiSidebarBottom, 'PanelBottom');
export const PanelLeftClose = /* @__PURE__ */ icon(HiPanelLeftClose, 'PanelLeftClose');
export const PanelLeftOpen = /* @__PURE__ */ icon(HiPanelLeftOpen, 'PanelLeftOpen');
export const Paperclip = /* @__PURE__ */ icon(HiAttachment, 'Paperclip');
export const PartyPopper = /* @__PURE__ */ icon(HiParty, 'PartyPopper');
export const PauseCircle = /* @__PURE__ */ icon(HiPauseCircle, 'PauseCircle');
export const PenLine = /* @__PURE__ */ icon(HiPenTool01, 'PenLine');
export const Pencil = /* @__PURE__ */ icon(HiPencil, 'Pencil');
export const PencilLine = /* @__PURE__ */ icon(HiPencilEdit01, 'PencilLine');
export const Percent = /* @__PURE__ */ icon(HiPercent, 'Percent');
export const Phone = /* @__PURE__ */ icon(HiCall02, 'Phone');
export const PieChart = /* @__PURE__ */ icon(HiPieChart, 'PieChart');
export const Pin = /* @__PURE__ */ icon(HiPin, 'Pin');
export const PinOff = /* @__PURE__ */ icon(HiPinOff, 'PinOff');
export const PlaneTakeoff = /* @__PURE__ */ icon(HiAirplaneTakeOff01, 'PlaneTakeoff');
export const Play = /* @__PURE__ */ icon(HiPlay, 'Play');
export const PlayCircle = /* @__PURE__ */ icon(HiPlayCircle, 'PlayCircle');
export const Plug = /* @__PURE__ */ icon(HiPlug01, 'Plug');
export const Plus = /* @__PURE__ */ icon(HiAdd01, 'Plus');
export const PlusCircle = /* @__PURE__ */ icon(HiAddCircle, 'PlusCircle');
export const Power = /* @__PURE__ */ icon(HiPowerService, 'Power');
export const PowerOff = /* @__PURE__ */ icon(HiShutDown, 'PowerOff');
export const Printer = /* @__PURE__ */ icon(HiPrinter, 'Printer');
export const QrCode = /* @__PURE__ */ icon(HiQrCode, 'QrCode');
export const Quote = /* @__PURE__ */ icon(HiQuoteUp, 'Quote');
export const Receipt = /* @__PURE__ */ icon(HiInvoice01, 'Receipt');
export const ReceiptIndianRupee = /* @__PURE__ */ icon(HiInvoice03, 'ReceiptIndianRupee');
export const ReceiptText = /* @__PURE__ */ icon(HiInvoice02, 'ReceiptText');
export const Redo2 = /* @__PURE__ */ icon(HiRedo02, 'Redo2');
export const RefreshCcw = /* @__PURE__ */ icon(HiRefresh, 'RefreshCcw');
export const RefreshCw = /* @__PURE__ */ icon(HiRefresh, 'RefreshCw');
export const Repeat = /* @__PURE__ */ icon(HiRepeat, 'Repeat');
export const Replace = /* @__PURE__ */ icon(HiExchange01, 'Replace');
export const Reply = /* @__PURE__ */ icon(HiMailReply01, 'Reply');
export const RotateCcw = /* @__PURE__ */ icon(HiRotateLeft01, 'RotateCcw');
export const RotateCw = /* @__PURE__ */ icon(HiRotateClockwise, 'RotateCw');
export const Route = /* @__PURE__ */ icon(HiRoute01, 'Route');
export const Rows3 = /* @__PURE__ */ icon(HiLayout3Row, 'Rows3');
export const Ruler = /* @__PURE__ */ icon(HiRuler, 'Ruler');
export const Satellite = /* @__PURE__ */ icon(HiSatellite, 'Satellite');
export const Save = /* @__PURE__ */ icon(HiFloppyDisk, 'Save');
export const Scale = /* @__PURE__ */ icon(HiJusticeScale01, 'Scale');
export const ScanFace = /* @__PURE__ */ icon(HiFaceId, 'ScanFace');
export const ScanLine = /* @__PURE__ */ icon(HiScan, 'ScanLine');
export const School = /* @__PURE__ */ icon(HiSchool, 'School');
export const Scissors = /* @__PURE__ */ icon(HiScissor, 'Scissors');
export const ScrollText = /* @__PURE__ */ icon(HiScroll, 'ScrollText');
export const Search = /* @__PURE__ */ icon(HiSearch01, 'Search');
export const SearchIcon = /* @__PURE__ */ icon(HiSearch01, 'SearchIcon');
export const SearchX = /* @__PURE__ */ icon(HiSearchRemove, 'SearchX');
export const Send = /* @__PURE__ */ icon(HiSent, 'Send');
export const SendHorizontal = /* @__PURE__ */ icon(HiSent, 'SendHorizontal');
export const Server = /* @__PURE__ */ icon(HiServerStack01, 'Server');
export const Settings = /* @__PURE__ */ icon(HiSettings01, 'Settings');
export const Settings2 = /* @__PURE__ */ icon(HiSettings02, 'Settings2');
export const Shapes = /* @__PURE__ */ icon(HiShapes, 'Shapes');
export const Sheet = /* @__PURE__ */ icon(HiTable02, 'Sheet');
export const Shield = /* @__PURE__ */ icon(HiShield01, 'Shield');
export const ShieldAlert = /* @__PURE__ */ icon(HiSecurityWarning, 'ShieldAlert');
export const ShieldBan = /* @__PURE__ */ icon(HiSecurityBlock, 'ShieldBan');
export const ShieldCheck = /* @__PURE__ */ icon(HiSecurityCheck, 'ShieldCheck');
export const ShieldOff = /* @__PURE__ */ icon(HiSecurityBlock, 'ShieldOff');
export const ShoppingCart = /* @__PURE__ */ icon(HiShoppingCart01, 'ShoppingCart');
export const Shrink = /* @__PURE__ */ icon(HiArrowShrink01, 'Shrink');
export const Sigma = /* @__PURE__ */ icon(HiSigma, 'Sigma');
export const Signpost = /* @__PURE__ */ icon(HiRoadWayside, 'Signpost');
export const Siren = /* @__PURE__ */ icon(HiAlert02, 'Siren');
export const SkipForward = /* @__PURE__ */ icon(HiNext, 'SkipForward');
export const Sliders = /* @__PURE__ */ icon(HiSlidersVertical, 'Sliders');
export const SlidersHorizontal = /* @__PURE__ */ icon(HiSlidersHorizontal, 'SlidersHorizontal');
export const Smartphone = /* @__PURE__ */ icon(HiSmartPhone01, 'Smartphone');
export const Smile = /* @__PURE__ */ icon(HiSmile, 'Smile');
export const SmilePlus = /* @__PURE__ */ icon(HiHappy, 'SmilePlus');
export const Snowflake = /* @__PURE__ */ icon(HiSnow, 'Snowflake');
export const Sparkles = /* @__PURE__ */ icon(HiSparkles, 'Sparkles');
export const Split = /* @__PURE__ */ icon(HiSplit, 'Split');
export const Square = /* @__PURE__ */ icon(HiSquare, 'Square');
export const SquareArrowOutUpRight = /* @__PURE__ */ icon(HiLinkSquare02, 'SquareArrowOutUpRight');
export const SquarePen = /* @__PURE__ */ icon(HiPen01, 'SquarePen');
export const SquareStack = /* @__PURE__ */ icon(HiLayers02, 'SquareStack');
export const Stamp = /* @__PURE__ */ icon(HiStamp, 'Stamp');
export const Star = /* @__PURE__ */ icon(HiStar, 'Star');
export const StarOff = /* @__PURE__ */ icon(HiStarOff, 'StarOff');
export const Stethoscope = /* @__PURE__ */ icon(HiStethoscope, 'Stethoscope');
export const StickyNote = /* @__PURE__ */ icon(HiStickyNote01, 'StickyNote');
export const Store = /* @__PURE__ */ icon(HiStore01, 'Store');
export const Sun = /* @__PURE__ */ icon(HiSun01, 'Sun');
export const Sunrise = /* @__PURE__ */ icon(HiSunrise, 'Sunrise');
export const Sunset = /* @__PURE__ */ icon(HiSunset, 'Sunset');
export const SwatchBook = /* @__PURE__ */ icon(HiSwatch, 'SwatchBook');
export const Syringe = /* @__PURE__ */ icon(HiInjection, 'Syringe');
export const Table2 = /* @__PURE__ */ icon(HiTable01, 'Table2');
export const Tag = /* @__PURE__ */ icon(HiTag01, 'Tag');
export const Tags = /* @__PURE__ */ icon(HiTags, 'Tags');
export const Target = /* @__PURE__ */ icon(HiTarget01, 'Target');
export const ThumbsDown = /* @__PURE__ */ icon(HiThumbsDown, 'ThumbsDown');
export const ThumbsUp = /* @__PURE__ */ icon(HiThumbsUp, 'ThumbsUp');
export const Ticket = /* @__PURE__ */ icon(HiTicket01, 'Ticket');
export const TicketX = /* @__PURE__ */ icon(HiTicket02, 'TicketX');
export const Timer = /* @__PURE__ */ icon(HiTimer01, 'Timer');
export const ToggleLeft = /* @__PURE__ */ icon(HiToggleOff, 'ToggleLeft');
export const Trash2 = /* @__PURE__ */ icon(HiDelete02, 'Trash2');
export const TrendingDown = /* @__PURE__ */ icon(HiAnalyticsDown, 'TrendingDown');
export const TrendingUp = /* @__PURE__ */ icon(HiAnalyticsUp, 'TrendingUp');
export const TriangleAlert = /* @__PURE__ */ icon(HiAlert02, 'TriangleAlert');
export const TriangleAlertIcon = /* @__PURE__ */ icon(HiAlert02, 'TriangleAlertIcon');
export const Trophy = /* @__PURE__ */ icon(HiChampion, 'Trophy');
export const Truck = /* @__PURE__ */ icon(HiTruck, 'Truck');
export const Type = /* @__PURE__ */ icon(HiText, 'Type');
export const Undo2 = /* @__PURE__ */ icon(HiUndo02, 'Undo2');
export const Unlock = /* @__PURE__ */ icon(HiSquareUnlock01, 'Unlock');
export const Upload = /* @__PURE__ */ icon(HiUpload01, 'Upload');
export const UploadCloud = /* @__PURE__ */ icon(HiCloudUpload, 'UploadCloud');
export const User = /* @__PURE__ */ icon(HiUser, 'User');
export const UserCheck = /* @__PURE__ */ icon(HiUserCheck01, 'UserCheck');
export const UserCog = /* @__PURE__ */ icon(HiUserSettings01, 'UserCog');
export const UserMinus = /* @__PURE__ */ icon(HiUserMinus01, 'UserMinus');
export const UserPlus = /* @__PURE__ */ icon(HiUserAdd01, 'UserPlus');
export const UserRound = /* @__PURE__ */ icon(HiUserCircle, 'UserRound');
export const UserRoundCheck = /* @__PURE__ */ icon(HiUserCheck01, 'UserRoundCheck');
export const UserRoundCog = /* @__PURE__ */ icon(HiUserSettings01, 'UserRoundCog');
export const UserRoundPlus = /* @__PURE__ */ icon(HiUserAdd01, 'UserRoundPlus');
export const UserRoundX = /* @__PURE__ */ icon(HiUserRemove01, 'UserRoundX');
export const UserSearch = /* @__PURE__ */ icon(HiUserSearch01, 'UserSearch');
export const UserX = /* @__PURE__ */ icon(HiUserRemove01, 'UserX');
export const Users = /* @__PURE__ */ icon(HiUserGroup, 'Users');
export const UsersRound = /* @__PURE__ */ icon(HiUserGroup, 'UsersRound');
export const Variable = /* @__PURE__ */ icon(HiVariable, 'Variable');
export const Video = /* @__PURE__ */ icon(HiVideo01, 'Video');
export const Volume2 = /* @__PURE__ */ icon(HiVolumeHigh, 'Volume2');
export const VolumeX = /* @__PURE__ */ icon(HiVolumeMute01, 'VolumeX');
export const Wallet = /* @__PURE__ */ icon(HiWallet01, 'Wallet');
export const Wand2 = /* @__PURE__ */ icon(HiMagicWand01, 'Wand2');
export const Warehouse = /* @__PURE__ */ icon(HiWarehouse, 'Warehouse');
export const Wifi = /* @__PURE__ */ icon(HiWifi01, 'Wifi');
export const WifiOff = /* @__PURE__ */ icon(HiWifiOff01, 'WifiOff');
export const Workflow = /* @__PURE__ */ icon(HiWorkflowCircle01, 'Workflow');
export const WrapText = /* @__PURE__ */ icon(HiTextWrap, 'WrapText');
export const Wrench = /* @__PURE__ */ icon(HiWrench01, 'Wrench');
export const X = /* @__PURE__ */ icon(HiCancel01, 'X');
export const XCircle = /* @__PURE__ */ icon(HiCancelCircle, 'XCircle');
export const XIcon = /* @__PURE__ */ icon(HiCancel01, 'XIcon');
export const Zap = /* @__PURE__ */ icon(HiFlash, 'Zap');
