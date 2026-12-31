import { setAppLook } from '../../platform/theme/appLook';
import { useAppLook } from '../../platform/theme/useAppLook';

/** Settings › General: the app's look on this device. Applies at once, in every window; it is not part of the saved account settings. */
export default function AppLookSetting() {
  const look = useAppLook();
  return <section className="reader-summary-settings app-look-setting" aria-label="Appearance">
    <header><h2>Appearance</h2></header>
    <div className="app-look-choices" role="radiogroup" aria-label="Look">
      {(['blue', 'dark'] as const).map(name => <button key={name} type="button" role="radio" aria-checked={look === name} className={`app-look-choice app-look-choice-${name}`} onClick={() => setAppLook(name)}>
        <span className="app-look-swatch" aria-hidden="true"><i/><i/><i/></span>
        <strong>{name === 'blue' ? 'Blue' : 'Dark'}</strong>
      </button>)}
    </div>
  </section>;
}
