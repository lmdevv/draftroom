import type { ReactElement } from "react";
import {
  ArrowRight,
  ChartColumn,
  ChartLine,
  ChartPie,
  Check,
  CircleQuestionMark,
  DraftingCompass,
  File,
  FileText,
  Images,
  Info,
  Lock,
  PencilRuler,
  PenTool,
  Presentation,
  SwatchBook,
  Table2,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import { PageIcon } from "@draftroom/core";

type PageIconDescriptor = {
  readonly label: string;
  readonly Icon: LucideIcon;
};

type PageIconOption = PageIconDescriptor & {
  readonly id: PageIcon;
};

const PAGE_ICON_REGISTRY: Readonly<Record<PageIcon, PageIconDescriptor>> = {
  arrow: { label: "Arrow", Icon: ArrowRight },
  padlock: { label: "Padlock", Icon: Lock },
  check: { label: "Check", Icon: Check },
  cross: { label: "Cross", Icon: X },
  info: { label: "Info", Icon: Info },
  question: { label: "Question", Icon: CircleQuestionMark },
  design: { label: "Design", Icon: PencilRuler },
  vector: { label: "Vector", Icon: PenTool },
  images: { label: "Images", Icon: Images },
  table: { label: "Table", Icon: Table2 },
  presentation: { label: "Presentation", Icon: Presentation },
  blueprint: { label: "Blueprint", Icon: DraftingCompass },
  swatches: { label: "Swatches", Icon: SwatchBook },
  "bar-chart": { label: "Bar chart", Icon: ChartColumn },
  "line-chart": { label: "Line chart", Icon: ChartLine },
  "pie-chart": { label: "Pie chart", Icon: ChartPie },
  junk: { label: "Junk", Icon: Trash2 },
  paper: { label: "Paper", Icon: File },
};

/** All supported page icons in canonical schema order for the sidebar icon picker. */
export const PAGE_ICON_OPTIONS: readonly PageIconOption[] = PageIcon.literals.map((id) => {
  const { label, Icon } = PAGE_ICON_REGISTRY[id];

  return { id, label, Icon };
});

type PageGlyphProps = {
  readonly icon: PageIcon | undefined;
};

/** Render a page's custom icon or the default document icon when unset. */
export function PageGlyph({ icon }: PageGlyphProps): ReactElement {
  const Icon = icon === undefined ? FileText : PAGE_ICON_REGISTRY[icon].Icon;

  return <Icon aria-hidden="true" data-page-icon={icon ?? "default"} />;
}
