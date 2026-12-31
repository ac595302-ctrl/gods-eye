import {
  GEMINI_35_FLASH_MODEL,
  NEX_N2_PRO_FREE_ROUTE,
} from '../../../../platform/ai/runtime/aiModelRoutes';

export type DossierModelOption = {
  route: string;
  label: string;
  providerLabel: string;
  note: string;
};

export const DEFAULT_DOSSIER_MODEL = GEMINI_35_FLASH_MODEL;

export const DOSSIER_MODEL_OPTIONS: DossierModelOption[] = [
  {
    route: GEMINI_35_FLASH_MODEL,
    label: 'Gemini 3.5 Flash',
    providerLabel: 'Gemini',
    note: 'Default fast dossier synthesis route.',
  },
  {
    route: NEX_N2_PRO_FREE_ROUTE,
    label: 'Nex-N2-Pro',
    providerLabel: 'OpenRouter Free',
    note: 'OpenRouter free route for agentic dossier synthesis. Free models may rate-limit or change availability.',
  },
];
