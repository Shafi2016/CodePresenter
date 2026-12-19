import { useState } from "react";
import { Button } from "../ui/button";
import { useAuth } from "@/contexts/AuthContext";
import { hasFirebaseConfig } from "@/lib/firebase";

export function AuthButton() {
  const { currentUser, signInWithGoogle, logout } = useAuth();
  const [pending, setPending] = useState(false);
  if (!hasFirebaseConfig) return null;
  return <Button size="sm" variant="outline" disabled={pending} onClick={async () => {
    setPending(true);
    try {
      await (currentUser ? logout() : signInWithGoogle());
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Google sign-in failed");
    } finally {
      setPending(false);
    }
  }}>{currentUser ? "Sign out" : "Connect Google Drive"}</Button>;
}
