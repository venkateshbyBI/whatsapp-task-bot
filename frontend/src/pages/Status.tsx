import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { Icon } from "../components/icons";

function StatusPage({ code, title, text, icon }: { code: string; title: string; text: string; icon: string }) {
  return (
    <motion.div className="status-page" initial={{ opacity: 0, scale: .96 }} animate={{ opacity: 1, scale: 1 }} transition={{ type: "spring", stiffness: 200, damping: 22 }}>
      <motion.div className="status-code" animate={{ y: [0, -8, 0] }} transition={{ duration: 4, repeat: Infinity, ease: "easeInOut" }}>{code}</motion.div>
      <div className="big-ico orange" style={{ width: 56, height: 56, borderRadius: 16 }}><Icon name={icon} size={26} /></div>
      <h1>{title}</h1>
      <p className="muted" style={{ maxWidth: 440 }}>{text}</p>
      <div className="row wrap" style={{ justifyContent: "center" }}>
        <Link to="/" className="btn btn-primary"><Icon name="home" size={15} /> Go to dashboard</Link>
        <button className="btn" onClick={() => history.back()}><Icon name="arrowLeft" size={15} /> Go back</button>
      </div>
    </motion.div>
  );
}

export function AccessDenied() {
  return <StatusPage code="403" icon="shield" title="Access denied" text="Your role doesn't include this page. If you think you need it, ask your Admin." />;
}

export function NotFound() {
  return <StatusPage code="404" icon="search" title="Page not found" text="The page you're looking for doesn't exist or has moved." />;
}
