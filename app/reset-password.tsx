import React, { useState } from "react";
import {
  View,
  Text,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  ActivityIndicator,
} from "react-native";
import { useRouter } from "expo-router";
import * as Linking from "expo-linking";
import { useForm, Controller } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { supabase } from "@/lib/supabase";
import { useAuthStore } from "@/stores/authStore";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { WebForm } from "@/components/ui/WebForm";
import Logo from "../assets/logo.svg";

const emailSchema = z.object({
  email: z.string().email("Enter a valid email"),
});

const passwordSchema = z
  .object({
    password: z.string().min(6, "Password must be at least 6 characters"),
    confirmPassword: z.string(),
  })
  .refine((d) => d.password === d.confirmPassword, {
    message: "Passwords don't match",
    path: ["confirmPassword"],
  });

type EmailForm = z.infer<typeof emailSchema>;
type PasswordForm = z.infer<typeof passwordSchema>;

/**
 * Where Supabase should send the user after they click the recovery link.
 * Both of these have to be on the project's allowed redirect URL list
 * (Supabase Dashboard → Authentication → URL Configuration).
 */
function resetRedirectUrl() {
  if (Platform.OS === "web") {
    // window.location.origin rather than a hardcoded host so this also works on
    // localhost and Vercel preview deploys.
    return `${window.location.origin}/reset-password`;
  }
  return Linking.createURL("/reset-password");
}

/** Shared chrome so both halves of the flow look like the login screen. */
function Shell({ children }: { children: React.ReactNode }) {
  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      className="flex-1 bg-[#FFFFED]"
    >
      <ScrollView
        contentContainerClassName="flex-grow justify-center px-6 py-12"
        className="bg-[#FFFFED]"
        keyboardShouldPersistTaps="handled"
      >
        <View className="mb-8 items-center">
          <Logo width={100} height={100} style={{ marginBottom: 12 }} />
          <Text
            style={{
              fontFamily: "Lobster_400Regular",
              fontSize: 26,
              color: "#FC9853",
              letterSpacing: 0.5,
              lineHeight: 32,
              textAlign: "center",
            }}
          >
            Mattox Family
          </Text>
          <Text
            style={{
              fontFamily: "Lobster_400Regular",
              fontSize: 26,
              color: "#FC9853",
              letterSpacing: 0.5,
              lineHeight: 32,
              textAlign: "center",
            }}
          >
            Home Management
          </Text>
        </View>
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function ErrorBanner({ message }: { message: string }) {
  return (
    <View className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 mb-4">
      <Text className="text-red-600 text-sm">{message}</Text>
    </View>
  );
}

// ── Step 1: no session — ask for the email and send a recovery link ───────────
function RequestResetLink() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  const {
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<EmailForm>({ resolver: zodResolver(emailSchema) });

  const onSend = async (data: EmailForm) => {
    setError(null);
    setLoading(true);
    const email = data.email.trim().toLowerCase();
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(
      email,
      { redirectTo: resetRedirectUrl() }
    );
    setLoading(false);
    if (resetError) {
      setError(resetError.message);
      return;
    }
    setSentTo(email);
  };

  if (sentTo) {
    return (
      <Shell>
        <View className="bg-green-50 border border-green-200 rounded-xl px-4 py-3 mb-6">
          <Text className="text-green-700 text-sm font-medium mb-1">
            Check your email
          </Text>
          <Text className="text-green-700 text-sm">
            If an account exists for {sentTo}, a link to set a new password is on
            its way. The link opens this app and expires after one hour.
          </Text>
        </View>
        <Button
          title="Back to Sign In"
          variant="secondary"
          onPress={() => router.replace("/(auth)/login")}
        />
      </Shell>
    );
  }

  return (
    <Shell>
      <Text className="text-xl font-bold text-gray-900 mb-1 text-center">
        Reset your password
      </Text>
      <Text className="text-gray-500 text-sm mb-6 text-center">
        Enter your email and we'll send you a link to set a new password. Use
        this if you joined from an invite email and never created one.
      </Text>

      {error && <ErrorBanner message={error} />}

      <WebForm onSubmit={handleSubmit(onSend)}>
        <Controller
          control={control}
          name="email"
          render={({ field: { onChange, value, onBlur } }) => (
            <Input
              label="Email"
              value={value}
              onChangeText={onChange}
              onBlur={onBlur}
              keyboardType="email-address"
              autoCapitalize="none"
              autoComplete="email"
              error={errors.email?.message}
              placeholder="you@example.com"
            />
          )}
        />
        <Button
          title="Send Reset Link"
          onPress={handleSubmit(onSend)}
          loading={loading}
          className="mt-2"
        />
      </WebForm>

      <View className="flex-row justify-center mt-6">
        <Text
          className="text-blue-600 font-semibold"
          onPress={() => router.replace("/(auth)/login")}
        >
          Back to sign in
        </Text>
      </View>
    </Shell>
  );
}

// ── Step 2: recovery link established a session — set the new password ────────
function SetNewPassword() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const {
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<PasswordForm>({ resolver: zodResolver(passwordSchema) });

  const onSave = async (data: PasswordForm) => {
    setError(null);
    setLoading(true);
    const { error: updateError } = await supabase.auth.updateUser({
      password: data.password,
    });
    if (updateError) {
      setLoading(false);
      setError(updateError.message);
      return;
    }

    // The recovery link already signed them in, but sign out anyway and send
    // them through the normal form once. Two reasons: it proves the new password
    // actually works, and the default global scope revokes every other session,
    // so a forwarded recovery email can't leave someone else logged in.
    await supabase.auth.signOut().catch(() => {});
    setLoading(false);
    router.replace("/(auth)/login");
  };

  return (
    <Shell>
      <Text className="text-xl font-bold text-gray-900 mb-1 text-center">
        Set a new password
      </Text>
      <Text className="text-gray-500 text-sm mb-6 text-center">
        Choose a password you'll use to sign in from now on. You'll be asked to
        sign in with it once you save.
      </Text>

      {error && <ErrorBanner message={error} />}

      <WebForm onSubmit={handleSubmit(onSave)}>
        <Controller
          control={control}
          name="password"
          render={({ field: { onChange, value, onBlur } }) => (
            <Input
              label="New Password"
              value={value}
              onChangeText={onChange}
              onBlur={onBlur}
              secureTextEntry
              autoComplete="new-password"
              error={errors.password?.message}
              placeholder="••••••••"
            />
          )}
        />
        <Controller
          control={control}
          name="confirmPassword"
          render={({ field: { onChange, value, onBlur } }) => (
            <Input
              label="Confirm New Password"
              value={value}
              onChangeText={onChange}
              onBlur={onBlur}
              secureTextEntry
              autoComplete="new-password"
              error={errors.confirmPassword?.message}
              placeholder="••••••••"
            />
          )}
        />
        <Button
          title="Save Password"
          onPress={handleSubmit(onSave)}
          loading={loading}
          className="mt-2"
        />
      </WebForm>
    </Shell>
  );
}

export default function ResetPasswordScreen() {
  const { session, authReady } = useAuthStore();

  // Wait for INITIAL_SESSION before deciding which half to show. On web the
  // recovery tokens arrive in the URL hash and detectSessionInUrl consumes them
  // a tick after mount, so branching early would flash the wrong form.
  if (!authReady) {
    return (
      <View className="flex-1 items-center justify-center bg-[#FFFFED]">
        <ActivityIndicator size="large" />
      </View>
    );
  }

  return session ? <SetNewPassword /> : <RequestResetLink />;
}
