import { AuthFormCard } from "@/components/AuthFormCard";

export const revalidate = 21600;

export default function LoginPage() {
  return <AuthFormCard mode="login" />;
}
