// Minimal stand-in for `next/link` backed by react-router.
import { forwardRef, type AnchorHTMLAttributes } from "react";
import { Link as RouterLink } from "react-router-dom";

type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & {
  href: string;
  prefetch?: boolean;
  scroll?: boolean;
  replace?: boolean;
};

const Link = forwardRef<HTMLAnchorElement, Props>(function Link(
  { href, prefetch: _prefetch, scroll, replace, ...rest },
  ref
) {
  return <RouterLink ref={ref} to={href} replace={replace} preventScrollReset={scroll === false} {...rest} />;
});

export default Link;
