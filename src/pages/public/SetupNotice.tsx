export default function SetupNotice() {
  return (
    <div className="grid min-h-screen place-items-center bg-brand-950 p-6 text-white">
      <div className="max-w-lg rounded-2xl bg-white/5 p-8 ring-1 ring-white/10">
        <h1 className="text-xl font-bold text-gold-300">Setup required</h1>
        <p className="mt-3 text-sm text-white/80">
          The app is not connected to Supabase yet. Create a <code className="rounded bg-white/10 px-1">.env</code> file (copy{' '}
          <code className="rounded bg-white/10 px-1">.env.example</code>) and set <code className="rounded bg-white/10 px-1">VITE_SUPABASE_URL</code> and{' '}
          <code className="rounded bg-white/10 px-1">VITE_SUPABASE_ANON_KEY</code>, or add them in your hosting provider's environment settings, then rebuild.
          See README.md for the full setup guide.
        </p>
      </div>
    </div>
  );
}
