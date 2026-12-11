import { health } from "@orgflow/api-client";
import { useQuery } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { Link, Route, Routes } from "react-router";

function Status() {
  const query = useQuery({
    queryKey: ["health"],
    queryFn: async () => {
      const result = await health({ throwOnError: true });
      return result.data;
    },
  });
  if (query.isPending) return <p role="status">Checking server…</p>;
  if (query.isError) return <p role="alert">Server unreachable</p>;
  return <p role="status">Server status: {query.data.status}</p>;
}

function ServerForm() {
  const { register, handleSubmit, formState } = useForm<{ name: string }>();
  return (
    <form onSubmit={handleSubmit(() => undefined)} aria-label="Placeholder form">
      <label htmlFor="name">Name</label>
      <input id="name" {...register("name", { required: "Name is required" })} />
      {formState.errors.name && <span role="alert">{formState.errors.name.message}</span>}
      <button type="submit">Save</button>
    </form>
  );
}

export function App() {
  return (
    <main>
      <h1>OrgFlow</h1>
      <nav aria-label="Primary">
        <Link to="/">Home</Link> <Link to="/form">Form</Link>
      </nav>
      <Routes>
        <Route path="/" element={<Status />} />
        <Route path="/form" element={<ServerForm />} />
      </Routes>
    </main>
  );
}
