import React, { useContext } from 'react';
import { Nav, Navbar } from 'rsuite'
import InfoIcon from '@rsuite/icons/InfoRound';
import GitHubIcon from '@rsuite/icons/legacy/Github';
import { CodeLanguage } from '../constants';
import { CodeContext } from './CodeContext';
import { useThemePreference, type ThemePreference } from '../hooks/useDarkMode'

import styles from './Header.module.css'

const Header: React.FunctionComponent = () => {
  const { codeLanguage } = useContext(CodeContext)
  const theme = useThemePreference()
  const documentationLink = determineDocumentationLink(codeLanguage)
  return (
    <Navbar appearance="subtle" className={styles.header}>
      <Navbar.Brand {...{href: "https://playwright.tech"}}>
        <span className={styles.mark} aria-hidden="true">&gt;_</span>
        <strong className={styles.hideSmallScreens}>Try</strong>{' '}
        <strong>Playwright</strong>
      </Navbar.Brand>
      <Navbar.Content align="right">
        <Nav>
          <Nav.Item as="div" className={styles.themeItem}>
            <label className={styles.themeLabel}>
              <span className={styles.hideSmallScreens}>Theme</span>
              <select aria-label="Color theme" value={theme.preference}
                onChange={event => theme.setPreference(event.target.value as ThemePreference)}>
                <option value="system">System</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </select>
            </label>
          </Nav.Item>
          <Nav.Item href={documentationLink} target="_blank" rel="noopener noreferrer" icon={<InfoIcon />}>
            <span className={styles.hideSmallScreens}>
              Documentation
            </span>
            <span className={styles.hideBigScreens}>
              Docs
            </span>
          </Nav.Item>
          <Nav.Item href="https://github.com/mxschmitt/try-playwright" icon={<GitHubIcon />}>
            <span className={styles.hideSmallScreens} style={{paddingRight: 5}}>
              View
            </span>
            Source
          </Nav.Item>
        </Nav>
      </Navbar.Content>
    </Navbar>
  )
}

export default Header;


function determineDocumentationLink(codeLanguage: CodeLanguage):string {
  switch (codeLanguage) {
    case CodeLanguage.JAVA:
      return "https://playwright.dev/java/docs/intro"
    case CodeLanguage.PYTHON:
      return "https://playwright.dev/python/docs/intro"
    case CodeLanguage.DOTNET:
        return "https://playwright.dev/dotnet/docs/intro"
    default:
      return "https://playwright.dev/docs/intro"
  }
}
