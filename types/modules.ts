import type { LucideIcon } from "lucide-react";

export type FeatureId =
  | "sms"
  | "dashboard"
  | "properties"
  | "deals"
  | "facebookWatcher"
  | "ai"
  | "market"
  | "priceRadar"
  | "calendar"
  | "rentals"
  | "renovations"
  | "documents"
  | "crm"
  | "settings";

export type ModuleDefinition = {
  id: FeatureId;
  title: string;
  href: string;
  icon: LucideIcon;
};
