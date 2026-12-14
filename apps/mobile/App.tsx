
import React, { useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';

type UserRole = 'DRIVER' | 'HOST';
type AuthMode = 'LOGIN' | 'REGISTER';

export default function App() {
  const [mode, setMode] = useState<AuthMode>('LOGIN');
  const [role, setRole] = useState<UserRole>('DRIVER');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const handleSubmit = () => {
    if (mode === 'REGISTER' && !name.trim()) {
      Alert.alert('Missing name', 'Please enter your full name.');
      return;
    }

    if (!email.trim() || !email.includes('@')) {
      Alert.alert('Invalid email', 'Please enter a valid email address.');
      return;
    }

    if (password.length < 8) {
      Alert.alert(
        'Invalid password',
        'Password must contain at least 8 characters.',
      );
      return;
    }

    Alert.alert(
      'Authentication UI ready',
      `Your ${mode === 'LOGIN' ? 'login' : 'registration'} form is ready for ${role.toLowerCase()} mode. We will connect the backend next.`,
    );
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="light" />

      <KeyboardAvoidingView
        style={styles.keyboardView}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.header}>
            <View style={styles.logoBox}>
              <Text style={styles.logo}>⚡</Text>
            </View>

            <Text style={styles.brand}>ChargeShare</Text>
            <Text style={styles.tagline}>
              Find a charger. Power your journey.
            </Text>
          </View>

          <View style={styles.card}>
            <Text style={styles.heading}>
              {mode === 'LOGIN' ? 'Welcome back!' : 'Create account'}
            </Text>

            <Text style={styles.description}>
              {mode === 'LOGIN'
                ? 'Sign in to continue your charging journey.'
                : 'Join the ChargeShare community today.'}
            </Text>

            <Text style={styles.sectionLabel}>I WANT TO JOIN AS</Text>

            <View style={styles.roleContainer}>
              <Pressable
                onPress={() => setRole('DRIVER')}
                style={[
                  styles.roleButton,
                  role === 'DRIVER' && styles.selectedRole,
                ]}
              >
                <Text style={styles.roleIcon}>🚗</Text>
                <Text
                  style={[
                    styles.roleTitle,
                    role === 'DRIVER' && styles.selectedRoleText,
                  ]}
                >
                  Driver
                </Text>
                <Text style={styles.roleDescription}>
                  Find charging points
                </Text>
              </Pressable>

              <Pressable
                onPress={() => setRole('HOST')}
                style={[
                  styles.roleButton,
                  role === 'HOST' && styles.selectedRole,
                ]}
              >
                <Text style={styles.roleIcon}>⚡</Text>
                <Text
                  style={[
                    styles.roleTitle,
                    role === 'HOST' && styles.selectedRoleText,
                  ]}
                >
                  Host
                </Text>
                <Text style={styles.roleDescription}>
                  Share your charger
                </Text>
              </Pressable>
            </View>

            <View style={styles.modeContainer}>
              <Pressable
                onPress={() => setMode('LOGIN')}
                style={[
                  styles.modeButton,
                  mode === 'LOGIN' && styles.activeMode,
                ]}
              >
                <Text
                  style={[
                    styles.modeText,
                    mode === 'LOGIN' && styles.activeModeText,
                  ]}
                >
                  Login
                </Text>
              </Pressable>

              <Pressable
                onPress={() => setMode('REGISTER')}
                style={[
                  styles.modeButton,
                  mode === 'REGISTER' && styles.activeMode,
                ]}
              >
                <Text
                  style={[
                    styles.modeText,
                    mode === 'REGISTER' && styles.activeModeText,
                  ]}
                >
                  Register
                </Text>
              </Pressable>
            </View>

            {mode === 'REGISTER' && (
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Full name</Text>
                <TextInput
                  style={styles.input}
                  placeholder="Enter your full name"
                  placeholderTextColor="#8290A3"
                  value={name}
                  onChangeText={setName}
                  autoCapitalize="words"
                />
              </View>
            )}

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Email address</Text>
              <TextInput
                style={styles.input}
                placeholder="you@example.com"
                placeholderTextColor="#8290A3"
                value={email}
                onChangeText={setEmail}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Password</Text>

              <View style={styles.passwordContainer}>
                <TextInput
                  style={styles.passwordInput}
                  placeholder="Minimum 8 characters"
                  placeholderTextColor="#8290A3"
                  value={password}
                  onChangeText={setPassword}
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                />

                <Pressable onPress={() => setShowPassword(!showPassword)}>
                  <Text style={styles.showPassword}>
                    {showPassword ? 'HIDE' : 'SHOW'}
                  </Text>
                </Pressable>
              </View>
            </View>

            <Pressable
              onPress={handleSubmit}
              style={({ pressed }) => [
                styles.submitButton,
                pressed && styles.buttonPressed,
              ]}
            >
              <Text style={styles.submitText}>
                {mode === 'LOGIN' ? 'Sign In' : 'Create Account'}
              </Text>
              <Text style={styles.arrow}>→</Text>
            </Pressable>

            <Text style={styles.terms}>
              By continuing, you agree to our Terms of Service and Privacy
              Policy.
            </Text>
          </View>

          <Text style={styles.footer}>
            POWERING A CONNECTED EV COMMUNITY
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#101827',
  },
  keyboardView: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: 22,
    paddingTop: 28,
    paddingBottom: 30,
  },
  header: {
    alignItems: 'center',
    marginBottom: 30,
  },
  logoBox: {
    height: 64,
    width: 64,
    borderRadius: 20,
    backgroundColor: '#183D35',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 12,
  },
  logo: {
    fontSize: 36,
  },
  brand: {
    fontSize: 29,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  tagline: {
    fontSize: 13,
    color: '#A9B7C9',
    marginTop: 7,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 22,
  },
  heading: {
    fontSize: 25,
    fontWeight: '800',
    color: '#142033',
  },
  description: {
    color: '#778397',
    fontSize: 13,
    marginTop: 7,
    marginBottom: 25,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#66758A',
    letterSpacing: 1,
    marginBottom: 12,
  },
  roleContainer: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 22,
  },
  roleButton: {
    flex: 1,
    padding: 13,
    borderWidth: 1.5,
    borderColor: '#E4E9EF',
    borderRadius: 15,
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
  },
  selectedRole: {
    borderColor: '#16856A',
    backgroundColor: '#EAF7F2',
  },
  roleIcon: {
    fontSize: 25,
    marginBottom: 6,
  },
  roleTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#344054',
  },
  selectedRoleText: {
    color: '#08785C',
  },
  roleDescription: {
    fontSize: 10,
    color: '#778397',
    marginTop: 5,
    textAlign: 'center',
  },
  modeContainer: {
    flexDirection: 'row',
    backgroundColor: '#F0F3F7',
    borderRadius: 12,
    padding: 4,
    marginBottom: 22,
  },
  modeButton: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 11,
    borderRadius: 9,
  },
  activeMode: {
    backgroundColor: '#FFFFFF',
  },
  modeText: {
    color: '#788598',
    fontWeight: '600',
  },
  activeModeText: {
    color: '#08785C',
    fontWeight: '800',
  },
  inputGroup: {
    marginBottom: 17,
  },
  inputLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#344054',
    marginBottom: 8,
  },
  input: {
    height: 50,
    borderWidth: 1,
    borderColor: '#E1E6ED',
    borderRadius: 11,
    paddingHorizontal: 14,
    fontSize: 14,
    color: '#172033',
    backgroundColor: '#FAFBFC',
  },
  passwordContainer: {
    height: 50,
    borderWidth: 1,
    borderColor: '#E1E6ED',
    borderRadius: 11,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FAFBFC',
  },
  passwordInput: {
    flex: 1,
    fontSize: 14,
    color: '#172033',
  },
  showPassword: {
    fontSize: 10,
    fontWeight: '800',
    color: '#08785C',
    padding: 8,
  },
  submitButton: {
    height: 54,
    backgroundColor: '#08785C',
    borderRadius: 13,
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonPressed: {
    opacity: 0.8,
  },
  submitText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  arrow: {
    color: '#FFFFFF',
    fontSize: 22,
    marginLeft: 10,
  },
  terms: {
    textAlign: 'center',
    color: '#8994A4',
    fontSize: 10,
    lineHeight: 16,
    marginTop: 18,
  },
  footer: {
    textAlign: 'center',
    color: '#7E91A9',
    fontSize: 9,
    letterSpacing: 1.5,
    marginTop: 25,
  },
});
