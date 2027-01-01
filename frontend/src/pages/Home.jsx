import PostFeed from "@/components/post/PostFeed";
import StoriesRow from "@/components/story/StoriesRow";

const Home = () => {
  return (
    <div className="px-4 py-6 sm:px-6">
      <h1 className="text-2xl font-bold text-[#1B1C20] dark:text-white">
        Home
      </h1>

      <div className="w-full flex flex-col mx-auto justify-center max-w-2xl mt-6 space-y-6">
        <StoriesRow />
        <PostFeed />
      </div>
    </div>
  );
};

export default Home;
