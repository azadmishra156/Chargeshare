import { AppButton, type AppButtonProps } from './app-button';

/** The main action of a screen. Use one per screen. */
export function PrimaryButton(props: AppButtonProps) {
  return <AppButton {...props} variant="primary" />;
}
