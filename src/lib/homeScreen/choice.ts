export type HomeScreenPage = 'none' | 'iphone-safari' | 'iphone-other' | 'android';

interface Facts {
  userAgent: string;
  maxTouchPoints: number;
  width: number;
  height: number;
  standalone: boolean;
  skipped: boolean;
}

export function homeScreenPage({ userAgent, maxTouchPoints, width, height, standalone, skipped }: Facts): HomeScreenPage {
  // Use the short side of the screen, even sideways or in a narrow window on a tablet.
  const short = Math.min(width, height);
  if (standalone || skipped || !(maxTouchPoints > 0 && short > 0 && short < 600)) return 'none';
  if (/iPad|Tablet|Web[0O]S|SmartTV|Android TV|Windows/i.test(userAgent)) return 'none';
  if (/\biPhone\b/i.test(userAgent)) {
    // Some apps append their name to Safari's whole user agent.
    const safari = /Version\/\S+ Mobile\/\S+ Safari\/[\d.]+$/i.test(userAgent)
      && !/CriOS|FxiOS|EdgiOS|OPiOS|WhatsApp|Instagram|FBAN|FBAV|GSA\//i.test(userAgent);
    return safari ? 'iphone-safari' : 'iphone-other';
  }
  return /\bAndroid\b.*\bMobile\b/i.test(userAgent) ? 'android' : 'none';
}
