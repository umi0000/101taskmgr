import {
  Bell,
  CaretDown,
  Cpu,
  Cube,
  GearSix,
  Key,
  List,
  MagnifyingGlass,
  SignOut,
  SquaresFour,
  UsersThree,
  X,
} from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useApp } from '../context/AppContext';
import { getInitials } from '../lib/format';

export function AppLayout() {
  const { publicConfig, user, isAdmin, canManageResources, logout } = useApp();
  const navigate = useNavigate();
  const location = useLocation();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [announcementOpen, setAnnouncementOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState('');

  const searchInputRef = useRef<HTMLInputElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const announcementRef = useRef<HTMLDivElement>(null);

  // Close mobile sidebar & menus on route change
  useEffect(() => {
    setMobileMenuOpen(false);
    setUserMenuOpen(false);
  }, [location.pathname, location.search]);

  // Global Cmd/Ctrl+K shortcut focuses sidebar task search
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Close popovers on outside click
  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target as Node)) {
        setUserMenuOpen(false);
      }
      if (announcementRef.current && !announcementRef.current.contains(e.target as Node)) {
        setAnnouncementOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  const handleQuickSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const q = quickQuery.trim();
    navigate(q ? `/tasks?q=${encodeURIComponent(q)}` : '/tasks');
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const siteName = publicConfig.site.site_name || '101taskmgr';
  const announcement = publicConfig.site.announcement.trim();
  const isPreview = publicConfig.env_mode === 'preview';

  const roleLabel = isAdmin
    ? '管理员'
    : user?.permissions.length
      ? '授权成员'
      : '成员';

  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    `group flex items-center justify-between rounded-md px-3 py-2 text-sm transition-colors duration-150 ${
      isActive
        ? 'bg-[#F3F4F6] font-semibold text-[#111827]'
        : 'font-medium text-[#4B5563] hover:bg-[#F3F4F6]/70 hover:text-[#111827]'
    }`;

  const sidebarContent = (
    <div className="flex h-full flex-col">
      {/* Sidebar Quick Search */}
      <form onSubmit={handleQuickSearch} className="p-3">
        <div className="relative">
          <MagnifyingGlass
            size={15}
            aria-hidden="true"
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#9CA3AF]"
          />
          <input
            ref={searchInputRef}
            type="text"
            value={quickQuery}
            onChange={(e) => setQuickQuery(e.target.value)}
            placeholder="搜索任务..."
            aria-label="快速搜索任务"
            className="w-full rounded-md border border-[#E5E7EB] bg-white py-1.5 pl-8 pr-10 text-xs text-[#111827] placeholder:text-[#9CA3AF] transition-colors focus:border-[#F38020] focus:outline-none"
          />
          <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border border-[#E5E7EB] bg-[#FAFAFA] px-1 py-0.5 text-[10px] font-medium text-[#9CA3AF]">
            ⌘K
          </span>
        </div>
      </form>

      {/* Main Navigation */}
      <nav aria-label="主导航" className="flex-1 space-y-1 overflow-y-auto px-2.5 pb-4">
        <NavLink to="/tasks" className={navLinkClass}>
          {({ isActive }) => (
            <>
              <span className="flex items-center gap-2.5">
                <SquaresFour
                  size={17}
                  weight={isActive ? 'fill' : 'regular'}
                  aria-hidden="true"
                  className={isActive ? 'text-[#111827]' : 'text-[#6B7280] group-hover:text-[#111827]'}
                />
                <span>任务首页</span>
              </span>
              {isActive && <span className="h-1.5 w-1.5 rounded-full bg-[#F38020]" aria-hidden="true" />}
            </>
          )}
        </NavLink>

        <NavLink to="/resources" className={navLinkClass}>
          {({ isActive }) => (
            <>
              <span className="flex items-center gap-2.5">
                <Cpu
                  size={17}
                  weight={isActive ? 'fill' : 'regular'}
                  aria-hidden="true"
                  className={isActive ? 'text-[#111827]' : 'text-[#6B7280] group-hover:text-[#111827]'}
                />
                <span className="flex flex-col leading-tight">
                  <span>资源发放</span>
                  <span className="text-[11px] font-normal text-[#9CA3AF]">
                    {canManageResources ? '台账与分发管理' : '我收到的资源'}
                  </span>
                </span>
              </span>
              {isActive && <span className="h-1.5 w-1.5 rounded-full bg-[#F38020]" aria-hidden="true" />}
            </>
          )}
        </NavLink>

        {isAdmin && (
          <div className="pt-4">
            <div className="mb-1.5 border-t border-[#E5E7EB] px-3 pt-4 text-[11px] font-medium uppercase tracking-wider text-[#9CA3AF]">
              管理
            </div>
            <div className="space-y-1">
              <NavLink to="/admin/users" className={navLinkClass}>
                {({ isActive }) => (
                  <>
                    <span className="flex items-center gap-2.5">
                      <UsersThree
                        size={17}
                        weight={isActive ? 'fill' : 'regular'}
                        aria-hidden="true"
                        className={isActive ? 'text-[#111827]' : 'text-[#6B7280] group-hover:text-[#111827]'}
                      />
                      <span>用户与权限</span>
                    </span>
                    {isActive && <span className="h-1.5 w-1.5 rounded-full bg-[#F38020]" aria-hidden="true" />}
                  </>
                )}
              </NavLink>

              <NavLink to="/admin/settings" className={navLinkClass}>
                {({ isActive }) => (
                  <>
                    <span className="flex items-center gap-2.5">
                      <GearSix
                        size={17}
                        weight={isActive ? 'fill' : 'regular'}
                        aria-hidden="true"
                        className={isActive ? 'text-[#111827]' : 'text-[#6B7280] group-hover:text-[#111827]'}
                      />
                      <span>系统设置</span>
                    </span>
                    {isActive && <span className="h-1.5 w-1.5 rounded-full bg-[#F38020]" aria-hidden="true" />}
                  </>
                )}
              </NavLink>
            </div>
          </div>
        )}
      </nav>
    </div>
  );

  return (
    <div className="flex min-h-screen flex-col bg-white">
      {/* Top 56px Header Bar */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-[#E5E7EB] bg-white px-4 lg:px-5">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label={mobileMenuOpen ? '关闭菜单' : '打开菜单'}
            className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-[#E5E7EB] text-[#4B5563] hover:bg-[#F3F4F6] lg:hidden"
          >
            {mobileMenuOpen ? <X size={18} /> : <List size={18} />}
          </button>

          <Link to="/tasks" className="flex items-center gap-2.5">
            {publicConfig.site.logo_url ? (
              <img
                src={publicConfig.site.logo_url}
                alt={siteName}
                className="h-7 w-7 rounded-md object-contain"
              />
            ) : (
              <span className="flex h-7 w-7 items-center justify-center rounded-md bg-[#F38020] text-white">
                <Cube size={17} weight="fill" aria-hidden="true" />
              </span>
            )}
            <span className="text-[15px] font-semibold tracking-tight text-[#111827]">
              {siteName}
            </span>
          </Link>

          {isPreview && (
            <span className="rounded-full border border-[#FED7AA] bg-[#FFF7ED] px-2 py-0.5 text-[11px] font-medium text-[#C2410C]">
              Preview
            </span>
          )}
        </div>

        <div className="flex items-center gap-2.5">
          {announcement && (
            <div ref={announcementRef} className="relative">
              <button
                type="button"
                onClick={() => setAnnouncementOpen((v) => !v)}
                aria-label="查看站点公告"
                aria-expanded={announcementOpen}
                className="relative inline-flex h-8 w-8 items-center justify-center rounded-md border border-transparent text-[#4B5563] transition-colors hover:border-[#E5E7EB] hover:bg-[#FAFAFA] hover:text-[#111827]"
              >
                <Bell size={18} />
                <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-[#F38020]" />
              </button>
              {announcementOpen && (
                <div className="absolute right-0 mt-2 w-80 rounded-lg border border-[#E5E7EB] bg-white p-4 shadow-lg">
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#111827]">站点公告</span>
                    <button
                      type="button"
                      onClick={() => setAnnouncementOpen(false)}
                      aria-label="关闭公告"
                      className="text-[#9CA3AF] hover:text-[#4B5563]"
                    >
                      <X size={14} />
                    </button>
                  </div>
                  <p className="whitespace-pre-wrap text-xs leading-relaxed text-[#4B5563]">
                    {announcement}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* User Profile Dropdown */}
          {user && (
            <div ref={userMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setUserMenuOpen((v) => !v)}
                aria-expanded={userMenuOpen}
                className="flex items-center gap-2 rounded-full border border-[#E5E7EB] bg-white py-1 pl-1.5 pr-2.5 text-xs transition-colors hover:border-[#D1D5DB] hover:bg-[#FAFAFA]"
              >
                <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#F3F4F6] text-[11px] font-semibold text-[#374151]">
                  {getInitials(user.display_name || user.username)}
                </span>
                <span className="hidden font-medium text-[#111827] sm:inline">
                  {user.display_name}
                </span>
                <span className="hidden text-[#9CA3AF] sm:inline">· {roleLabel}</span>
                <CaretDown size={12} aria-hidden="true" className="text-[#6B7280]" />
              </button>

              {userMenuOpen && (
                <div className="absolute right-0 mt-2 w-56 rounded-lg border border-[#E5E7EB] bg-white py-1.5 shadow-lg">
                  <div className="border-b border-[#F3F4F6] px-3.5 py-2">
                    <p className="truncate text-sm font-medium text-[#111827]">
                      {user.display_name}
                    </p>
                    <p className="truncate text-xs text-[#6B7280]">@{user.username}</p>
                  </div>

                  {isAdmin && (
                    <Link
                      to="/setup-credentials"
                      className="flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#374151] hover:bg-[#FAFAFA]"
                    >
                      <Key size={15} aria-hidden="true" className="text-[#6B7280]" />
                      <span>修改管理员账号密码</span>
                    </Link>
                  )}

                  <button
                    type="button"
                    onClick={handleLogout}
                    className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2]"
                  >
                    <SignOut size={15} aria-hidden="true" />
                    <span>退出登录</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </header>

      {/* Body Shell: Fixed Left Vertical Sidebar + Main White Canvas */}
      <div className="flex flex-1">
        {/* Desktop Sidebar */}
        <aside className="hidden w-60 shrink-0 border-r border-[#E5E7EB] bg-[#FAFAFA] lg:block">
          <div className="sticky top-14 h-[calc(100vh-3.5rem)]">{sidebarContent}</div>
        </aside>

        {/* Mobile Sidebar Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-40 flex lg:hidden">
            <div
              className="fixed inset-0 bg-black/25"
              onClick={() => setMobileMenuOpen(false)}
              aria-hidden="true"
            />
            <aside className="relative z-10 w-64 border-r border-[#E5E7EB] bg-[#FAFAFA] pt-2 shadow-xl">
              {sidebarContent}
            </aside>
          </div>
        )}

        {/* Main Content Canvas */}
        <main className="min-w-0 flex-1 bg-white">
          <div className="mx-auto max-w-6xl px-5 py-7 sm:px-8">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
