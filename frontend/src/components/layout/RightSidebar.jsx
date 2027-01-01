import { useAuth } from "@/context/AuthContext";
import { Avatar, AvatarFallback, AvatarImage } from "../ui/avatar";
import { useNavigate } from "react-router-dom";
import SuggestedUser from "./SuggestedUser";

const RightSidebar = () => {
  const { user } = useAuth();
  const navigate = useNavigate();

  return (
    // A real flex column, so the page can never be laid out underneath it.
    <aside className="hidden w-80 shrink-0 text-[#1B1C20] xl:block 2xl:w-100 dark:text-white">
      {/* Bottom padding keeps the last row clear of the Messages pill */}
      <div className="sticky top-0 h-dvh overflow-y-auto px-5 pt-7 pb-24">
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <button
             type="button"
             onClick={() => navigate("/profile")}
             className="cursor-pointer">
              <Avatar className="size-11">
              <AvatarImage src={user?.profilePicture?.url} alt="auth_image" />
              <AvatarFallback className="dark:bg-[#2A180E] dark:text-[#FF4D00]">{user?.username?.charAt(0).toUpperCase() || "U"}</AvatarFallback>
            </Avatar>
            </button>

            <div className="min-w-0">
              <button
              type="button"
              onClick={() => navigate("/profile")}
              className="cursor-pointer hover:text-orange-600 hover:font-semibold">
                <h1 className="font-semibold text-sm">{user?.username}</h1>
              </button>
              <p className="truncate text-xs text-[#686A72] dark:text-neutral-400">{user?.bio}</p>
            </div>
          </div>


            <button
            type="button"
            onClick={() => navigate("/profile/edit")}
            className="text-orange-500 font-semibold hover:font-bold cursor-pointer text-sm">
              Edit
            </button>
        </div>

        <SuggestedUser />
      </div>
    </aside>
  );
};

export default RightSidebar;
