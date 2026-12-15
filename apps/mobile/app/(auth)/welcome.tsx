import Ionicons, { type IoniconsIconName } from '@react-native-vector-icons/ionicons';
import { useRouter } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { BrandMark } from '@/components/brand-mark';
import { PrimaryButton } from '@/components/primary-button';
import { ScreenContainer } from '@/components/screen-container';
import { SecondaryButton } from '@/components/secondary-button';
import { colors, radius, spacing, typography } from '@/theme';

export default function WelcomeScreen() {
  const router = useRouter();

  return (
    <ScreenContainer centered>
      <BrandMark />

      <View style={styles.intro}>
        <Text accessibilityRole="header" style={styles.heading}>
          Find EV charging when you need it.
        </Text>
        <Text style={styles.support}>
          Charge at private points shared by hosts near you. Plan ahead, or get help when your
          battery is low.
        </Text>
      </View>

      <View style={styles.card}>
        <Feature
          icon="calendar-outline"
          title="Scheduled charging"
          description="Book a time slot that fits your day."
        />
        <View style={styles.divider} />
        <Feature
          icon="flash-outline"
          title="Emergency charging"
          description="Ask nearby hosts for a charge right away."
        />
      </View>

      <View style={styles.actions}>
        <PrimaryButton label="Get Started" onPress={() => router.push('/register')} />
        <SecondaryButton label="I already have an account" onPress={() => router.push('/login')} />
      </View>
    </ScreenContainer>
  );
}

interface FeatureProps {
  icon: IoniconsIconName;
  title: string;
  description: string;
}

function Feature({ icon, title, description }: FeatureProps) {
  return (
    <View style={styles.feature}>
      <View style={styles.featureIcon}>
        <Ionicons name={icon} size={24} color={colors.primary} />
      </View>
      <View style={styles.featureText}>
        <Text style={styles.featureTitle}>{title}</Text>
        <Text style={styles.featureDescription}>{description}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  intro: { gap: spacing.md },
  heading: { ...typography.display, color: colors.text, textAlign: 'center' },
  support: { ...typography.body, color: colors.textSecondary, textAlign: 'center' },
  card: {
    gap: spacing.lg,
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  divider: { height: 1, backgroundColor: colors.border },
  feature: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  featureIcon: {
    width: 48,
    height: 48,
    borderRadius: radius.md,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  featureText: { flex: 1 },
  featureTitle: { ...typography.button, color: colors.text },
  featureDescription: { ...typography.label, fontWeight: '400', color: colors.textSecondary },
  actions: { gap: spacing.md },
});
