import { Accordion, Accordions } from 'fumadocs-ui/components/accordion';
import { File, Files, Folder } from 'fumadocs-ui/components/files';
import { ImageZoom } from 'fumadocs-ui/components/image-zoom';
import { Step, Steps } from 'fumadocs-ui/components/steps';
import { Tab, Tabs } from 'fumadocs-ui/components/tabs';
import { TypeTable } from 'fumadocs-ui/components/type-table';
import defaultMdxComponents from 'fumadocs-ui/mdx';
import { icons } from 'lucide-react';
import type { MDXComponents } from 'mdx/types';
import type { ComponentProps } from 'react';
import { INSTALL_COMMAND } from '@/lib/site';
import { Brand, Diagram, Logos, Phone, Phones, Quote, Shot, Stats } from './docs/frames';
import { CopyCommand } from './landing/copy-command';

/** The one-line install, with this site's own address; `args` passes flags through (`--uninstall`). */
function InstallCommand({ args }: { args?: string }) {
  return (
    <div className="not-prose my-5">
      <CopyCommand command={args ? `${INSTALL_COMMAND} -s -- ${args}` : INSTALL_COMMAND} />
    </div>
  );
}

/** A lucide icon by name, so pages can write `icon={<Icon name="Bot" />}`; unknown names render nothing. */
function Icon({ name, ...props }: { name: string } & ComponentProps<'svg'>) {
  const Glyph = icons[name as keyof typeof icons];
  return Glyph ? <Glyph {...props} /> : null;
}

export function getMDXComponents(components?: MDXComponents) {
  return {
    ...defaultMdxComponents,
    img: (props: ComponentProps<'img'>) => (
      <ImageZoom {...(props as ComponentProps<typeof ImageZoom>)} />
    ),
    Accordion,
    Accordions,
    Files,
    Folder,
    File,
    Step,
    Steps,
    Tab,
    Tabs,
    TypeTable,
    Brand,
    Diagram,
    Logos,
    Phone,
    Phones,
    Quote,
    Shot,
    Stats,
    Icon,
    InstallCommand,
    ...components,
  } satisfies MDXComponents;
}

export const useMDXComponents = getMDXComponents;

declare global {
  type MDXProvidedComponents = ReturnType<typeof getMDXComponents>;
}
