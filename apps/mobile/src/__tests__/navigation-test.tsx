import { fireEvent, waitFor } from '@testing-library/react-native';
import { renderRouter, screen, testRouter } from 'expo-router/testing-library';

import { useAppStore } from '@/store/app-store';

const APP_DIR = './app';

beforeEach(() => {
  useAppStore.setState({ isReady: false });
  // The startup check reports the missing API URL, which is expected here.
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => jest.restoreAllMocks());

async function openWelcome() {
  await renderRouter(APP_DIR, { initialUrl: '/' });
  await waitFor(() => expect(screen).toHavePathname('/welcome'));
}

describe('startup', () => {
  it('continues to the welcome screen, not to the driver area', async () => {
    await openWelcome();

    expect(screen.getByText('Find EV charging when you need it.')).toBeOnTheScreen();
    expect(screen).toHaveSegments(['(auth)', 'welcome']);
  });
});

describe('welcome screen', () => {
  it('opens registration from "Get Started"', async () => {
    await openWelcome();
    await fireEvent.press(screen.getByRole('button', { name: 'Get Started' }));

    expect(screen).toHavePathname('/register');
    expect(screen.getByText('Join as a driver')).toBeOnTheScreen();
  });

  it('opens login from "I already have an account"', async () => {
    await openWelcome();
    await fireEvent.press(screen.getByRole('button', { name: 'I already have an account' }));

    expect(screen).toHavePathname('/login');
  });
});

describe('login and registration screens', () => {
  it('link to each other without growing the history', async () => {
    await openWelcome();
    await testRouter.push('/login');
    await fireEvent.press(screen.getByRole('link', { name: /Create an account/ }));
    expect(screen).toHavePathname('/register');

    await fireEvent.press(screen.getByRole('link', { name: /Log in/ }));
    expect(screen).toHavePathname('/login');

    await fireEvent.press(screen.getByRole('button', { name: 'Go back' }));
    expect(screen).toHavePathname('/welcome');
  });

  it('go back to the welcome screen when opened directly', async () => {
    await renderRouter(APP_DIR, { initialUrl: '/login' });
    await fireEvent.press(screen.getByRole('button', { name: 'Go back' }));

    expect(screen).toHavePathname('/welcome');
  });
});

describe('login form', () => {
  it('shows what is missing', async () => {
    await renderRouter(APP_DIR, { initialUrl: '/login' });
    await fireEvent.press(screen.getByRole('button', { name: 'Log in' }));

    expect(await screen.findByText('Enter your phone number.')).toBeOnTheScreen();
    expect(screen.getByText('Enter your password.')).toBeOnTheScreen();
  });

  it('says that login is unavailable and does not sign in', async () => {
    await renderRouter(APP_DIR, { initialUrl: '/login' });
    await fireEvent.changeText(screen.getByLabelText('Phone number'), '+91 98765 43210');
    await fireEvent.changeText(screen.getByLabelText('Password'), 'any password');
    await fireEvent.press(screen.getByRole('button', { name: 'Log in' }));

    expect(await screen.findByText(/Login isn’t available yet/)).toBeOnTheScreen();
    expect(screen).toHavePathname('/login');
  });
});

describe('registration form', () => {
  it('says that registration is unavailable for a valid form', async () => {
    await renderRouter(APP_DIR, { initialUrl: '/register' });
    await fireEvent.changeText(screen.getByLabelText('Full name'), 'Test Driver');
    await fireEvent.changeText(screen.getByLabelText('Email'), 'driver@example.test');
    await fireEvent.changeText(screen.getByLabelText('Phone number'), '98765 43210');
    await fireEvent.changeText(screen.getByLabelText('Password'), 'long enough password');
    await fireEvent.changeText(screen.getByLabelText('Confirm password'), 'long enough password');
    await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByText(/Registration isn’t available yet/)).toBeOnTheScreen();
    expect(screen).toHavePathname('/register');
  });
});

it('shows a way back for an unknown address', async () => {
  await renderRouter(APP_DIR, { initialUrl: '/does-not-exist' });

  expect(screen.getByText('This page doesn’t exist.')).toBeOnTheScreen();
});
