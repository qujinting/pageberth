import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { Logo } from "../components/ui";

export default function NotFound() {
  return (
    <div className="notfound">
      <Logo size={34} />
      <div className="notfound-code">404</div>
      <h1>这一页走丢了</h1>
      <p>它可能被移动、删除，或者链接本身就少了一点什么。</p>
      <Link to="/" className="btn btn-primary">
        <ArrowLeft size={16} /> 回到首页
      </Link>
    </div>
  );
}
