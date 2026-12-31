/** Quello che sa fare solo l'app Android: nel browser non c'è, e un'app vecchia può non sapere tutto. */
export const nativeApp = (window as {
  StreamboxApp?: {
    keyboard(show: boolean): void;
    game?(on: boolean): void;
    share?(text: string): void;
    bars?(color: string, light: boolean): void;
    vibrate?(ms: number): void;
  };
}).StreamboxApp;

/** Vibrazione leggera. Se può la fa l'app: quella delle pagine web Android la spegne quando il telefono è in silenzioso. */
export function buzz(ms: number): void {
  if (nativeApp?.vibrate) nativeApp.vibrate(ms);
  // Prima del primo tocco il browser non lo permette.
  else if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(ms);
}
