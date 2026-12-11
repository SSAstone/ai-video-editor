export interface PlanSeed {
  code: string;
  name: string;
  monthlyCredits: number;
  maxResolution: '720p' | '1080p' | '4k';
  maxStorageMb: number;
  priceMonthlyCents: number;
  features: string[];
}

export const DEFAULT_PLANS: PlanSeed[] = [
  {
    code: 'free',
    name: 'Starter Free',
    monthlyCredits: 100,
    maxResolution: '1080p',
    maxStorageMb: 2000,
    priceMonthlyCents: 0,
    features: ['1080p MP4 export', 'Basic AI editing', '100 credits / month', '2 GB storage'],
  },
  {
    code: 'pro',
    name: 'Pro Creator',
    monthlyCredits: 1000,
    maxResolution: '4k',
    maxStorageMb: 50000,
    priceMonthlyCents: 1900,
    features: ['4K MP4 export', 'Automatic subtitles', 'Silence removal', '1000 credits / month', '50 GB storage'],
  },
];

export const RESOLUTION_RANK: Record<string, number> = { '720p': 1, '1080p': 2, '4k': 3, custom: 2 };
