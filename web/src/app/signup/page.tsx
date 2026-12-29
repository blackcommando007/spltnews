import { AuthFormCard } from "@/components/AuthFormCard";

export const revalidate = 21600;

export default function SignupPage() {
  return <AuthFormCard mode="signup" />;
}
