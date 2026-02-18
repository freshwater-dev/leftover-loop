"use client";

import { useActionState } from "react";
import { signIn, signUp, type AuthState } from "@/app/auth/actions";

const initialState: AuthState = {};

export default function AuthForms() {
  const [signInState, signInAction, signInPending] = useActionState(signIn, initialState);
  const [signUpState, signUpAction, signUpPending] = useActionState(signUp, initialState);

  return (
    <div className="grid-2">
      <section className="panel stack">
        <h2>Sign In</h2>
        <p className="subtle">Return to your neighborhood wallet and live listings.</p>
        <form action={signInAction}>
          <input type="email" name="email" required placeholder="you@domain.com" />
          <input type="password" name="password" required minLength={6} placeholder="Password" />
          <button type="submit" disabled={signInPending}>
            {signInPending ? "Signing in..." : "Sign In"}
          </button>
          {signInState.error ? <p className="warn">{signInState.error}</p> : null}
        </form>
      </section>

      <section className="panel stack">
        <h2>Create Account</h2>
        <p className="subtle">Start sharing leftovers and earning credits by servings.</p>
        <form action={signUpAction}>
          <input type="text" name="display_name" required placeholder="Display name" />
          <input type="email" name="email" required placeholder="you@domain.com" />
          <input type="password" name="password" required minLength={6} placeholder="Password" />
          <button type="submit" disabled={signUpPending}>
            {signUpPending ? "Creating account..." : "Create Account"}
          </button>
          {signUpState.error ? <p className="warn">{signUpState.error}</p> : null}
        </form>
      </section>
    </div>
  );
}
