import { fireEvent, render, screen } from '@testing-library/react-native';

import { AppHeader } from '../app-header';
import { AppTextInput } from '../app-text-input';
import { LoadingIndicator } from '../loading-indicator';
import { PrimaryButton } from '../primary-button';
import { SecondaryButton } from '../secondary-button';

describe.each([
  ['PrimaryButton', PrimaryButton],
  ['SecondaryButton', SecondaryButton],
])('%s', (_name, Button) => {
  it('calls onPress', async () => {
    const onPress = jest.fn();
    await render(<Button label="Continue" onPress={onPress} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Continue' }));

    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it.each([{ disabled: true }, { loading: true }])('ignores presses with %j', async (props) => {
    const onPress = jest.fn();
    await render(<Button label="Continue" onPress={onPress} {...props} />);
    const button = screen.getByRole('button', { name: 'Continue' });
    await fireEvent.press(button);

    expect(onPress).not.toHaveBeenCalled();
    expect(button).toBeDisabled();
  });
});

describe('AppTextInput', () => {
  it('is found by its label and reports changes', async () => {
    const onChangeText = jest.fn();
    await render(<AppTextInput label="Email" onChangeText={onChangeText} />);
    await fireEvent.changeText(screen.getByLabelText('Email'), 'a@example.test');

    expect(onChangeText).toHaveBeenCalledWith('a@example.test');
  });

  it('shows the error in place of the hint', async () => {
    await render(<AppTextInput label="Phone" hint="With +91" error="Enter your phone number." />);

    expect(screen.getByRole('alert')).toHaveTextContent('Enter your phone number.');
    expect(screen.queryByText('With +91')).toBeNull();
  });

  it('hides a password until it is revealed', async () => {
    await render(<AppTextInput label="Password" isPassword />);
    const input = screen.getByLabelText('Password');
    expect(input.props.secureTextEntry).toBe(true);

    await fireEvent.press(screen.getByRole('button', { name: 'Show password' }));
    expect(input.props.secureTextEntry).toBe(false);
    expect(screen.getByRole('button', { name: 'Hide password' })).toBeOnTheScreen();
  });
});

describe('AppHeader', () => {
  it('has a back button only when it can go back', async () => {
    const onBack = jest.fn();
    await render(<AppHeader title="Log in" />);
    expect(screen.queryByRole('button')).toBeNull();

    await screen.rerender(<AppHeader title="Log in" onBack={onBack} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Go back' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

it('LoadingIndicator announces what is loading', async () => {
  await render(<LoadingIndicator label="Getting things ready" />);

  expect(screen.getByRole('progressbar', { name: 'Getting things ready' })).toBeOnTheScreen();
});
