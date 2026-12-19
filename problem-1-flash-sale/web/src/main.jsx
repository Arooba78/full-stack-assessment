import { createRoot } from "react-dom/client";
import Shop from "./Shop.jsx";
import Admin from "./Admin.jsx";
import "./styles.css";

// two pages: /admin and everything else is the shop
const Page = location.pathname.startsWith("/admin") ? Admin : Shop;
createRoot(document.getElementById("root")).render(<Page />);
