import plugins, { type ConfigPlugin } from "expo/config-plugins";

// Xcode 27 refuses to build a target whose deployment target is below iOS
// 15, and several pods still declare older ones on their own targets
// (GoogleSignIn, Sentry, and the GTM, Promises, AppAuth, and GoogleUtilities
// privacy bundles). Lifts every pod target to React Native's 15.1 floor in
// the generated Podfile's post_install; targets already above it keep theirs.
const POD_DEPLOYMENT_FLOOR = "15.1";
const podDeploymentFloorMarker = "# Paper Pairings pod deployment floor";
export const withPodDeploymentFloor: ConfigPlugin = (config) =>
  plugins.withPodfile(config, (podfile) => {
    const anchor = "post_install do |installer|";
    const { contents } = podfile.modResults;
    if (
      !contents.includes(podDeploymentFloorMarker) &&
      contents.includes(anchor)
    ) {
      podfile.modResults.contents = contents.replace(
        anchor,
        [
          anchor,
          `    ${podDeploymentFloorMarker}`,
          "    installer.pods_project.targets.each do |target|",
          "      target.build_configurations.each do |build_config|",
          `        if build_config.build_settings['IPHONEOS_DEPLOYMENT_TARGET'].to_f < ${POD_DEPLOYMENT_FLOOR}`,
          `          build_config.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '${POD_DEPLOYMENT_FLOOR}'`,
          "        end",
          "      end",
          "    end",
        ].join("\n"),
      );
    }
    return podfile;
  });
