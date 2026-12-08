"use client";

import { useEffect, useRef, useState } from "react";
import { DICTATION_LANGUAGES, DICTATION_PROVIDERS, ELEVENLABS_DICTATION_LANGUAGES, isDictationLanguage, isElevenLabsDictationLanguage, type DictationLanguage, type ElevenLabsDictationLanguage } from "@/src/core";
import { MenuShell } from "@/components/menu-shell";
import { useInteractionLayers } from "@/components/interaction-layers";
import { Hint } from "@/components/ui/hint";
import { SettingsMenuTrigger, SettingsRow, SettingsSegmentedControl } from "@/components/settings/controls";
import { SearchMenuList } from "@/components/settings/search-menu-list";
import { useDictationActive } from "@/components/dictation-state";
import { useDictationLanguage } from "@/components/dictation-preference";

type LanguagePreference = ReturnType<typeof useDictationLanguage>;

export function DictationLanguageSetting() {
	const preference = useDictationLanguage();
	const active = useDictationActive();
	return <SettingsRow label="Dictation language" testid="row-dictation-language" dimmed={active}>
		<DictationLanguagePicker key={preference.provider} preference={preference} disabled={active} />
	</SettingsRow>;
}

export function DictationProviderSetting() {
	const { provider, saving, error, saveProvider, load } = useDictationLanguage();
	const active = useDictationActive();
	return <SettingsRow label="Dictation provider" testid="row-dictation-provider" dimmed={active} hint={error ?? undefined}>
		<SettingsSegmentedControl label="Dictation provider" options={DICTATION_PROVIDERS.map(({ id, label }) => ({ value: id, label }))}
			value={provider ?? "deepgram"} disabled={active || saving} testidPrefix="dictation-provider"
			onChange={(value) => {
				if (active || saving) return;
				if (provider === undefined) void load().catch(() => {});
				else void saveProvider(value);
			}} />
	</SettingsRow>;
}

function DictationLanguagePicker({ preference, disabled }: {
	preference: LanguagePreference;
	disabled: boolean;
}) {
	const { provider, saving, error, load, save, saveElevenLabsLanguage } = preference;
	const language = provider === "elevenlabs" ? preference.elevenlabsLanguage : preference.language;
	const languages: readonly { code: DictationLanguage | ElevenLabsDictationLanguage; label: string }[] =
		provider === "elevenlabs" ? ELEVENLABS_DICTATION_LANGUAGES : DICTATION_LANGUAGES;
	const [open, setOpen] = useState(false);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const interactions = useInteractionLayers();
	const label = languages.find((item) => item.code === language)?.label ?? "—";

	useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
	useEffect(() => {
		if (!open) return;
		const onPointerDown = (event: PointerEvent) => {
			const popup = interactions.getTopLayer();
			if (popup?.kind !== "popup" || popup.anchorRef?.current !== triggerRef.current || !interactions.isElementEligible(popup.rootRef.current)) return;
			const target = event.target as Element;
			if (target instanceof Element && target.closest('[data-testid="dictation-language-menu"]')) return;
			if (!triggerRef.current?.contains(target)) setOpen(false);
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [open, interactions]);
	const pick = async (code: DictationLanguage | ElevenLabsDictationLanguage) => {
		if (disabled || saving || language === undefined) return;
		const saved = provider === "elevenlabs"
			? isElevenLabsDictationLanguage(code) && await saveElevenLabsLanguage(code)
			: isDictationLanguage(code) && await save(code);
		if (saved) {
			setOpen(false);
			if (interactions.isElementEligible(triggerRef.current) || interactions.isPopupOrigin(triggerRef.current)) triggerRef.current?.focus();
		}
	};

	return <>
		<Hint label={error ?? `Dictation language: ${label}`} side="top">
			<SettingsMenuTrigger
				ref={triggerRef}
				value={label}
				data-testid="dictation-language"
				aria-label={`Dictation language: ${label}`}
				aria-expanded={open && !disabled}
				disabled={disabled || saving}
				onClick={() => {
					setOpen((value) => !value);
					if (language === undefined) void load().catch(() => {});
				}}
				className="min-w-20 max-w-[65%]"
			/>
		</Hint>
		{open && !disabled && <MenuShell
			anchorRef={triggerRef}
			testid="dictation-language-menu"
			onClose={(reason) => { setOpen(false); if (reason === "escape") triggerRef.current?.focus(); return "closed"; }}
			preferredSide="down"
			menuClass="flex w-72 max-w-[calc(100vw-1rem)] flex-col rounded-xl border border-border bg-card p-2 text-xs shadow-xl"
		>
			<div onKeyDown={(event) => {
				if (event.key === "Enter") {
					// Empty search results must not submit the composer, but a
					// focused option button still needs Enter's native click.
					if (event.target instanceof HTMLInputElement) event.preventDefault();
					event.stopPropagation();
				}
			}}>
				{error && <div role="alert" className="mb-1.5 text-destructive">{error}</div>}
				<SearchMenuList
					items={languages}
					itemKey={(item) => item.code}
					searchTerms={(item) => [item.code, item.label]}
					isSelected={(item) => item.code === language}
					onPick={(item) => { void pick(item.code); }}
					disabled={saving || language === undefined}
					searchTestid="dictation-language-search"
					listTestid="dictation-language-list"
					optionTestid={(item) => `dictation-language-${item.code}`}
					ariaLabel="Search dictation languages"
					placeholder="Search languages…"
					empty="No languages match."
					renderItem={(item) => <span className="text-card-foreground">{item.label}</span>}
				/>
			</div>
		</MenuShell>}
	</>;
}
