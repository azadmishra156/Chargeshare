import { AppButton, type AppButtonProps } from './app-button';

export function SecondaryButton(props: AppButtonProps) {
  return <AppButton {...props} variant="secondary" />;
}
